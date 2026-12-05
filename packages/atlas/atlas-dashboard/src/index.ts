/** 汇总领域状态，检查官方 API 连接或第三方模型目录。 @module */
import { Service, type Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-llm'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import * as sessionRuntime from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-learning'
import type {} from '@deepseek-ai/dsh-atlas-decision'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import type {} from '@deepseek-ai/dsh-atlas-recovery'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type { DashboardFact, DashboardSnapshot, ModelObservation, ModelProbe, ModelProbeResult } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { atlasDashboard: AtlasDashboard }
}
const DEEPSEEK_API_ORIGIN = 'https://api.deepseek.com'
const nativeSession: typeof sessionRuntime = sessionRuntime

/** 控制同一路由的探测频次和最长等待时间。 */
export interface Config {
  /** 同一路由的最短检查间隔（毫秒），从上次检查开始时计。 */
  modelCheckIntervalMs: number
  /** 每次供应商检查的最长等待时间（毫秒）。 */
  modelCheckTimeoutMs: number
}
/** 默认每分钟检测一次可见路由。 */
export const Config: z<Partial<Config>, Config> = z.object({
  modelCheckIntervalMs: z.natural().min(30_000).max(600_000).default(60_000),
  modelCheckTimeoutMs: z.natural().min(1000).max(25_000).default(10_000),
})

/** 卸载时结束状态流和本服务的模型探测。 */
export class AtlasDashboard extends TypertRemoteService {
  static Config = Config
  static inject = ['atlasMemory', 'atlasLearning', 'atlasDecision', 'atlasResources', 'atlasChannels', 'atlasRecovery', 'agents',
    'settings', 'remoteAccess', 'llm', 'credentials']
  private readonly models = new Map<ModelObservation['sessionId'], ModelObservation>()
  private readonly checks = new Map<string, { startedAt: number; result: Promise<ModelProbe> }>()
  private routeLifetime = new AbortController()
  private revision = 0
  private readonly watchers = new Set<() => void>()
  private readonly lifetime = new AbortController()
  /** @param ctx 当前应用的服务上下文。 @param config 模型探测时限。 */
  constructor(ctx: Context, private readonly config: Config = Config({})) { super(ctx, 'atlasDashboard') }

  /**
   * @param header 待检查的会话头。
   * @returns 会话是否用于模型审计。
   */
  protected isAuditSession(header: SessionHeader): boolean {
    return nativeSession.isModelAuditSession(header)
  }

  protected [Service.init](): void {
    const changed = (): void => { this.revision++; for (const wake of this.watchers) wake() }
    this.ctx.on('atlas-memory/changed', changed)
    this.ctx.on('atlas-memory/embedding-index-changed', changed)
    this.ctx.on('atlas-memory/entity-classification-changed', changed)
    this.ctx.on('atlas-learning/status-changed', changed)
    this.ctx.on('atlas-decision/status-changed', changed)
    this.ctx.on('atlas-resources/status-changed', changed)
    this.ctx.on('atlas-channels/status-changed', changed)
    this.ctx.on('atlas-recovery/status-changed', changed)
    this.ctx.on('settings/document-updated', () => { this.models.clear(); this.clearChecks(); changed() })
    this.ctx.on('agent/status', ({ agent }) => { if (!this.isAuditSession(agent.session.header)) changed() })
    this.ctx.on('agent/assistant-stream', ({ agent, frame }) => {
      if (this.isAuditSession(agent.session.header) || frame.type === 'chunk' && frame.chunk.type !== 'finish') return
      const previous = this.models.get(agent.id)
      if (frame.type === 'start') {
        const route = agent.session.requestContext()
        if (route === undefined) return
        const same = previous?.provider === route.provider && previous.model === route.model
        this.models.set(agent.id, { sessionId: agent.id, provider: route.provider, model: route.model, busy: true,
          result: same ? previous.result : null, checkedAt: same ? previous.checkedAt : null })
      } else if (previous?.busy && frame.type === 'chunk' && frame.chunk.type === 'finish') {
        const kind = frame.chunk.reason.kind
        this.models.set(agent.id, { ...previous, busy: false, result: kind === 'aborted' ? null : kind === 'error' ? 'failure' : 'success',
          checkedAt: kind === 'aborted' ? null : frame.time })
      } else if (previous?.busy && frame.type === 'end') {
        this.models.set(agent.id, { ...previous, busy: false, result: null, checkedAt: null })
      } else return
      changed()
    })
    const invalidate = (): void => {
      this.clearChecks()
      if (this.models.size) { this.models.clear(); changed() }
    }
    this.ctx.on('llm/adapters-updated', invalidate)
    this.ctx.on('llm/models-updated', invalidate)
    this.ctx.on('credentials/reference-updated', invalidate)
    this.ctx.on('credentials/record-updated', invalidate)
    this.ctx.on('agent/disposed', ({ agent }) => {
      if (!this.isAuditSession(agent.session.header)) { this.models.delete(agent.id); changed() }
    })
    this.ctx.effect(() => () => { this.lifetime.abort() }, 'atlas-dashboard: close observers')
  }

  private clearChecks(): void {
    this.routeLifetime.abort()
    this.routeLifetime = new AbortController()
    this.checks.clear()
  }

  /** 仅由配置档所有者检查已保存的路由，同一时限内复用结果。
   * @param provider 已选供应商。
   * @param model 已选模型。
   * @returns 连接鉴权或目录结果，不发送生成请求。
   */
  @Remote
  async checkModel(provider: string, model: string): Promise<ModelProbe> {
    if (principalOf(this.ctx.invocation) !== undefined) {
      throw new RemoteError('remote-access/denied', 'Only the profile owner can check a model.', {
        action: 'atlasDashboard/checkModel', reason: 'no-allow',
      })
    }
    const startedAt = Date.now()
    for (const [route, check] of this.checks) {
      if (startedAt - check.startedAt >= this.config.modelCheckIntervalMs) this.checks.delete(route)
    }
    const key = provider === 'deepseek-official' ? provider : JSON.stringify([provider, model])
    const previous = this.checks.get(key)
    if (previous !== undefined) return previous.result
    const lifetime = AbortSignal.any([this.lifetime.signal, this.routeLifetime.signal])
    const result = this.probeModel(provider, model, lifetime)
    this.checks.set(key, { startedAt, result })
    return result
  }

  private async probeModel(provider: string, model: string, lifetime: AbortSignal): Promise<ModelProbe> {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(this.config.modelCheckTimeoutMs)])
    const official = provider === 'deepseek-official'
    let result: ModelProbeResult = official ? 'connection-failed' : 'catalog-unavailable'
    try {
      const route = this.ctx.llm.listConfigurableProviders().find(entry => entry.provider === provider)
      if (route !== undefined) {
        let value: unknown = this.ctx.settings.describe().find(entry => entry.ns === route.settingsNs)?.value
        for (const key of route.settingsPath) {
          value = typeof value === 'object' && value !== null && Object.hasOwn(value, key)
            ? (value as Record<string, unknown>)[key] : undefined
        }
        const profile = typeof value === 'object' && value !== null ? value : {}
        const baseURL = 'baseURL' in profile && typeof profile.baseURL === 'string' ? profile.baseURL : undefined
        if (official) {
          const reference = 'apiKeyEnv' in profile && typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : 'DEEPSEEK_API_KEY'
          result = await this.checkOfficial(baseURL, reference, signal)
        } else {
          const api = 'api' in profile && typeof profile.api === 'string' ? profile.api : undefined
          const listed = await this.ctx.llm.discoverModels(route.settingsNs,
            { provider, configuredModel: model, ...baseURL === undefined ? {} : { baseURL }, ...api === undefined ? {} : { api } }, signal)
          result = listed.some(entry => entry.id === model) ? 'listed' : 'not-listed'
        }
      }
    } catch (_error) { /* 保留当前检查路径的失败状态，不暴露供应商详情。 */ }
    lifetime.throwIfAborted()
    return { result, checkedAt: Date.now() }
  }

  private async checkOfficial(baseURL: string | undefined, reference: string, signal: AbortSignal): Promise<ModelProbeResult> {
    const endpoint = baseURL ?? launchEnvironmentOf(this.ctx).get('DEEPSEEK_BASE_URL')?.value ?? DEEPSEEK_API_ORIGIN
    if (new URL(endpoint).origin !== DEEPSEEK_API_ORIGIN) return 'connection-unverified'
    const key = (await this.ctx.credentials.resolve(credentialRef(reference)))?.value.trim()
    signal.throwIfAborted()
    if (!key) return 'credential-required'
    const response = await fetch(`${DEEPSEEK_API_ORIGIN}/user/balance`, {
      headers: { authorization: `Bearer ${key}` }, redirect: 'error', signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403) return 'credential-required'
      return response.status === 402 ? 'account-unavailable' : 'connection-failed'
    }
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null || !('is_available' in body) || typeof body.is_available !== 'boolean') {
      return 'connection-failed'
    }
    return body.is_available ? 'connected' : 'account-unavailable'
  }

  /** 只读取各来源已持有的状态；局部失败显示未知并保留其他来源。
   * @returns 不含密钥、网络端点、正文或备份文件的快照。
   */
  @Remote('snapshot')
  snapshot(): DashboardSnapshot {
    const ctx = this.ctx
    return { revision: this.revision, observedAt: Date.now(),
      models: this.read('models', () => [...this.models.values()].filter(value => ctx.remoteAccess.allows({ kind: 'session', id: value.sessionId }))),
      memory: this.read('memory', () => {
        const task = ctx.atlasMemory.embeddingIndexStatus()
        const preparation = task?.scope.kind === 'session' && !ctx.remoteAccess.allows({ kind: 'session', id: task.scope.key }) ? null : task
        const run = ctx.atlasMemory.entityClassificationStatus()
        const classification = run?.scope.kind === 'session' && !ctx.remoteAccess.allows({ kind: 'session', id: run.scope.key }) ? null : run
        return { ...ctx.atlasMemory.activitySummary(preparation?.scope), preparation, classification }
      }),
      learning: this.read('learning', () => {
        const value = ctx.atlasLearning.activitySummary()
        if (value.active?.sessionId != null && !ctx.remoteAccess.allows({ kind: 'session', id: value.active.sessionId })) return { ...value, active: null }
        return value
      }),
      decision: this.read('decision', () => {
        const value = ctx.atlasDecision.status()
        return { enabled: value.value.enabled, state: value.state, error: value.error, knowledge: value.value.purposes.knowledge,
          tool: value.value.purposes.tool, active: value.active.length, checkedAt: value.checkedAt }
      }),
      mcp: this.read('mcp', () => ctx.atlasResources.activitySummary()),
      bots: this.read('bots', () => ctx.atlasChannels.activitySummary()),
      backup: this.read('backup', () => ctx.atlasRecovery.activitySummary()),
      sessions: this.read('sessions', () => ctx.agents.list().filter(agent => agent.status === 'running' &&
        !this.isAuditSession(agent.session.header) &&
        !ctx.atlasMemory.isEntityClassificationSession(agent.id) &&
        ctx.remoteAccess.allows({ kind: 'session', id: agent.id })).map(agent => agent.id)),
    }
  }

  private read<T>(source: string, operation: () => T): DashboardFact<T> {
    try { return { available: true, value: operation() } }
    catch (error) { this.ctx.logger.warn('Dashboard source unavailable', { source, error }); return { available: false } }
  }

  /** 初始快照后只在状态变化时发布，连续变化合并，关闭立即释放。
   * @param signal 当前订阅生命周期。
   * @returns 当前快照与后续替代快照。
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<DashboardSnapshot> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    let pending = true
    let wake: (() => void) | undefined
    const changed = (): void => { pending = true; wake?.() }
    const aborted = (): void => { wake?.() }
    this.watchers.add(changed)
    lifetime.addEventListener('abort', aborted, { once: true })
    try {
      while (!lifetime.aborted) {
        if (pending) { pending = false; yield this.snapshot(); continue }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    } finally { this.watchers.delete(changed); lifetime.removeEventListener('abort', aborted) }
  }
}
export default AtlasDashboard
