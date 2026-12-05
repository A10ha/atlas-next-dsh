/** Atlas Bot 节点、身份路由与可追溯平台投递。 */
import { ChannelError } from './error.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import WebSocket, { WebSocketServer } from 'ws'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-tool-present/types'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-agent'
import type { AgentHandle, Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-permission-presets'
import { UserQuestionError } from '@deepseek-ai/dsh-user-questions'
import type {} from '@deepseek-ai/dsh-user-approval'
import type { WebRoute, WebUpgradeRoute } from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
import type { SessionId, TurnEndReason } from '@deepseek-ai/dsh-session/types'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { channelDomain, channelNodeSchema, channelRouteSchema, channelIncomingSchema, channelStateSchema } from './schema.ts'
import { assertFresh, decryptWecom, encryptWecom, equalSecret, normalizeIncoming, objectOf, optionalObject, parsePlatformJson, qqChallenge, textOf, verifyQq, wecomSignature, type PlatformObject } from './protocol.ts'
import { NativeConnection, platformRequest, qqToken, sendNative, weixinHeaders, type ChannelSecrets } from './native.ts'
import { WeixinAuthorization } from './authorization.ts'
import { imageMediaType, WeixinMedia } from './media.ts'
import { ChannelApprovals, isApprovalReply } from './approvals.ts'
import type { ChannelBinding, ChannelCatalog, ChannelCredentialsPut, ChannelDelivery, ChannelDeliveryId, ChannelIncoming, ChannelMutationResult, ChannelNode, ChannelNodeId, ChannelNodePut, ChannelNodeStatus, ChannelReplyPart, ChannelRoute, ChannelRouteId, ChannelState } from './types.ts'
export type * from './types.ts'
declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 已持有的运行状态变化，不触发外部调用。 @mode parallel */
    'atlas-channels/status-changed'(): void
  }
}

/** 渠道传输的部署参数，profile 必须显式配置。 */
export interface Config {
  /** HTTP 回调和 ABP 升级路由共用的绝对路径前缀，不含末尾斜杠。 */
  pathPrefix: string
  /** 单次入站 HTTP 正文或 ABP 消息的字节上限，至少为 1024。 */
  maxBodyBytes: number
  /** 已签名回调及 ABP 消息时间戳相对当前时间的允许偏差，单位为毫秒。 */
  replayWindowMs: number
  /** 平台 HTTP 请求、ABP 握手及投递回执的等待上限，单位为毫秒。 */
  requestTimeoutMs: number
  /** 人工审批从发出到确认或拒绝的最长等待时间，单位为毫秒。 */
  approvalTimeoutMs: number
  /** 原生连接失败后重试退避的起始间隔，单位为毫秒。 */
  retryMinMs: number
  /** 原生连接重试退避的间隔上限，单位为毫秒，不能小于起始间隔。 */
  retryMaxMs: number
  /** ABP 连接的心跳检查间隔，单位为毫秒。 */
  heartbeatMs: number
  /** 投递历史的保留目标条数；尚未结算的投递不会因裁剪而丢失。 */
  maxHistory: number
  /** 单次扫码授权的总等待上限，单位为毫秒。 */
  authorizationTimeoutMs: number
  /** 扫码状态查询及等待验证码的间隔，单位为毫秒。 */
  authorizationPollIntervalMs: number
  /** 微信媒体 CDN 的 origin；下载与上传禁止跨 origin 或跟随重定向。 */
  mediaCdnOrigin: string
  /** 单个媒体的编码字节上限；传输密文额外允许一个 AES 填充块。 */
  mediaMaxBytes: number
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    atlasChannels: AtlasChannels
  }
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** 已认证平台入站消息，在普通 DSH user/message 中可回放。 */
    'atlas-channel': {
      kind: 'atlas-channel'
      nodeId: ChannelNodeId
      deliveryId: ChannelDeliveryId
      sender: string
      conversation: string
    }
  }
}
interface NodeRuntime {
  controller: AbortController
  native: NativeConnection | undefined
  socket: WebSocket | undefined
  status: ChannelNodeStatus
  traces: Map<ChannelDeliveryId, string>
  pending: Map<string, {
    resolve: (receipt: string) => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>
}
const SECRET_FIELDS = ['secret', 'token', 'aes_key', 'bot_token', 'abp_token'] as const
const OK: ChannelMutationResult = {
  ok: true, code: 'committed',
}
function reject(code: string): ChannelMutationResult { return {
  ok: false, code,
} }
function deliveryId(nodeId: ChannelNodeId, incoming: ChannelIncoming): ChannelDeliveryId {
  return brandString<ChannelDeliveryId>(createHash('sha256').update(JSON.stringify([nodeId, incoming.conversation, incoming.messageId])).digest('hex'))
}
function bindingKey(nodeId: ChannelNodeId, conversation: string): string { return JSON.stringify([nodeId, conversation]) }

function isPendingManualDelivery(state: ChannelState, delivery: ChannelDelivery): boolean {
  return delivery.status === 'received' && state.bindings.some(binding => binding.key === delivery.bindingKey
    && binding.sessionId === delivery.sessionId && binding.mode === 'desktop')
}

function messageContent(incoming: ChannelIncoming): ContentBlock[] {
  return [
    ...(incoming.text === '' ? [] : [{ type: 'text' as const, text: incoming.text }]),
    ...(incoming.images ?? []).map(attachment => ({ type: 'image' as const, attachment })),
  ]
}

/** 原版 Host 通过 subagents 确定实时委派归属。 */
export interface ChannelHost {
  readonly belongsTo: (candidate: Agent, root: Agent) => boolean
}

/** 单个渠道域的所有者；Agent 执行事实仍由 DSH Session writer 维护。 */
export class AtlasChannels extends TypertRemoteService {
  static inject = ['storageDomain', 'credentials', 'webServer', 'agents', 'agentPresets', 'permissionPresets', 'sessions', 'sessionPersistence', 'sessionTitle', 'workspaceRegistry', 'tools', 'systemPrompt', 'attachments', 'llm']
  static Config: s<Config> = s.object({
    pathPrefix: s.string().required(),
    maxBodyBytes: s.number().step(1).min(1024).required(),
    replayWindowMs: s.number().step(1).min(1000).max(2147483647).required(),
    requestTimeoutMs: s.number().step(1).min(1000).max(2147483647).required(),
    approvalTimeoutMs: s.number().step(1).min(1).max(2147483647).required(),
    retryMinMs: s.number().step(1).min(10).max(2147483647).required(),
    retryMaxMs: s.number().step(1).min(10).max(2147483647).required(),
    heartbeatMs: s.number().step(1).min(100).max(2147483647).required(), maxHistory: s.number().step(1).min(10).required(),
    authorizationTimeoutMs: s.number().step(1).min(1000).max(2147483647).required(),
    authorizationPollIntervalMs: s.number().step(1).min(10).max(2147483647).required(),
    mediaCdnOrigin: s.string().required(), mediaMaxBytes: s.number().step(1).min(1).required(),
  })
  private domain!: Domain<typeof channelDomain>
  private media!: WeixinMedia
  private readonly runtimes = new Map<ChannelNodeId, NodeRuntime>()
  private readonly handles = new Map<SessionId, AgentHandle>()
  private readonly policies = new Map<SessionId, {
    agent: Agent
    dispose: () => void | Promise<void>
    update: (node: ChannelNode) => void
  }>()
  private readonly active = new Map<ChannelDeliveryId, {
    nodeId: ChannelNodeId
    bindingKey: string
    controller: AbortController
    task: Promise<void>
  }>()
  private readonly bindingTails = new Map<string, Promise<void>>()
  private readonly approvals = new ChannelApprovals()
  private readonly approvalReplyIds = new Map<ChannelDeliveryId, Set<ChannelDeliveryId>>()
  private readonly callbackPrompts = new Map<ChannelDeliveryId, { text: string; receipt: (value: string) => void }>()
  private readonly callbackFinals = new Map<ChannelDeliveryId, readonly ChannelDeliveryId[]>()
  private readonly upgrades = new Map<ChannelNodeId, () => void | Promise<void>>()
  private readonly abpServer: WebSocketServer
  private readonly authorizations = new Map<ChannelNodeId, WeixinAuthorization>()
  private readonly credentialPresence = new Map<ChannelNodeId, Record<string, boolean>>()
  private readonly catalogListeners = new Set<() => void>()
  private readonly lifetime = new AbortController()
  private stateTail: Promise<void> = Promise.resolve()
  private manageTail: Promise<void> = Promise.resolve()
  private closing = false
  /**
   * @param ctx DSH Host 服务。
   * @param config 明确的传输与保留策略。
   * @param host 原版 Host 的委派查询接口。Atlas 应用使用 Agent 注册表和专用会话分组。
   */
  constructor(ctx: Context, private readonly config: Config, private readonly host?: ChannelHost) {
    super(ctx, 'atlasChannels')
    this.abpServer = new WebSocketServer({ noServer: true, maxPayload: config.maxBodyBytes })
    if (!/^\/[a-zA-Z0-9/_-]+$/.test(config.pathPrefix) || config.pathPrefix.endsWith('/') || config.retryMaxMs < config.retryMinMs)
      throw new ChannelError('atlas-channels: invalid configuration')
    const cdn = new URL(config.mediaCdnOrigin)
    if (cdn.username !== '' || cdn.password !== '' || cdn.pathname !== '/' || cdn.search !== '' || cdn.hash !== ''
      || cdn.protocol !== 'https:' && !(cdn.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(cdn.hostname)))
      throw new ChannelError('atlas-channels: invalid configuration')
  }
  protected async [Service.init](): Promise<void> {
    this.domain = await this.ctx.storageDomain.open(channelDomain)
    if (this.host === undefined) {
      this.ctx.effect(() => this.ctx.workspaceRegistry.registerListingGroup('dsh-context', () => ({
        title: 'Bot 会话', sessionIds: this.botSessionIds(this.state()),
      })))
    }
    this.ctx.effect(() => async () => {
      this.closing = true
      this.lifetime.abort()
      await Promise.all([...this.authorizations.values()].map(operation => operation.stop()))
      this.authorizations.clear()
      for (const dispose of this.upgrades.values())
        await dispose()
      this.upgrades.clear()
      await this.manageTail
      await Promise.all([...this.runtimes.keys()].map(id => this.stopRuntime(id)))
      await Promise.allSettled([...this.active.values()].map(item => item.task))
      await Promise.all([...this.handles.values()].map(handle => handle.dispose()))
      this.handles.clear()
      for (const policy of this.policies.values())
        await policy.dispose()
      this.policies.clear()
      for (const socket of this.abpServer.clients)
        socket.terminate()
      await new Promise<void>((resolve) =>{  this.abpServer.close(() =>{  resolve() }) })
      await this.stateTail
      await this.domain.close()
    }, 'atlas-channels:drain')
    this.media = new WeixinMedia(this.ctx.attachments, {
      cdnOrigin: new URL(this.config.mediaCdnOrigin).origin,
      maxBytes: this.config.mediaMaxBytes, requestTimeoutMs: this.config.requestTimeoutMs,
    })
    await this.change((state) => {
      state.deliveries = state.deliveries.map((item) => {
        if (!['received', 'running', 'delivering'].includes(item.status) || isPendingManualDelivery(state, item)) return item
        return {
          ...item, status: 'unknown', error: 'interrupted-restart', updatedAt: Date.now(),
          ...(item.replyParts === undefined ? {} : { replyParts: this.interruptedParts(item.replyParts) }),
        }
      })
    })
    // 平台回调自行验证签名，不使用浏览器登录身份。
    const callback: WebRoute & { auth: 'anonymous' } = {
      kind: 'prefix', path: this.config.pathPrefix + '/callback', auth: 'anonymous',
      handler: (request, response) => this.callback(request, response),
    }
    this.ctx.effect(() => this.ctx.webServer.register(callback))
    this.ctx.on('agent/created', async ({ agent, signal }) => {
      const binding = this.state().bindings.find(item => item.sessionId === agent.id)
      if (binding)
        this.bindPolicy(agent, this.node(binding.targetNodeId))
      await this.recoverManualDeliveries(agent, signal)
      return undefined
    })
    this.ctx.on('agent/disposed', ({ agent }) => { if (this.policies.get(agent.id)?.agent === agent)
      this.policies.delete(agent.id) })
    for (const node of this.state().nodes) {
      this.registerUpgrade(node.id)
      await this.refreshCredentialPresence(node.id)
    }
    for (const node of this.state().nodes) {
      if (node.enabled && node.desired !== 'stopped')
        await this.startRuntime(node)
    }
  }
  private state(): ChannelState { return this.domain.global.get() }
  private botSessionIds(state: ChannelState): SessionId[] {
    return [...new Set([...(state.sessionIds ?? []), ...state.bindings.map(binding => binding.sessionId),
      ...state.deliveries.flatMap(delivery => delivery.sessionId === null ? [] : [delivery.sessionId])])]
  }
  private change<T>(operation: (state: ChannelState) => T, replaceSessionIds = false): Promise<T> {
    const task = this.stateTail.then(async () => {
      const previous = this.state()
      const next = structuredClone(previous)
      const value = operation(next)
      next.sessionIds = [...new Set([...(replaceSessionIds ? [] : this.botSessionIds(previous)), ...this.botSessionIds(next)])]
      await this.domain.global.set(next)
      this.catalogChanged()
      return value
    })
    this.stateTail = task.then(() => { }, () => { })
    return task
  }
  private manage<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing)
      return Promise.reject(new ChannelError('channels-closing'))
    const task = this.manageTail.then(() => {
      if (this.closing)
        throw new ChannelError('channels-closing')
      return operation()
    })
    this.manageTail = task.then(() => { }, () => { })
    return task
  }
  private catalogChanged(): void {
    this.ctx.emit('atlas-channels/status-changed')
    for (const listener of this.catalogListeners)
      listener()
  }
  private async refreshCredentialPresence(id: ChannelNodeId): Promise<void> {
    const values = await this.secrets(id)
    this.credentialPresence.set(id, Object.fromEntries(SECRET_FIELDS.map(field => [field, Boolean(values[field])])))
    this.catalogChanged()
  }
  private async stopAuthorization(id: ChannelNodeId): Promise<void> {
    await this.authorizations.get(id)?.stop()
  }
  private setRuntimeStatus(id: ChannelNodeId, state: ChannelNodeStatus['state'], error = ''): void {
    const runtime = this.runtimes.get(id)
    if (!runtime || runtime.controller.signal.aborted || runtime.status.state === state && runtime.status.error === error)
      return
    runtime.status.state = state
    runtime.status.error = error
    runtime.status.connected = state === 'ready'
    this.catalogChanged()
  }
  private node(id: ChannelNodeId): ChannelNode { const node = this.state().nodes.find(item => item.id === id); if (!node)
    throw new ChannelError('node-not-found'); return node }
  private nodeStatus(node: ChannelNode): ChannelNodeStatus {
    return this.runtimes.get(node.id)?.status ?? {
      id: node.id, state: 'stopped', inflight: 0, error: '', callbackPath: `${this.config.pathPrefix}/callback/${node.id}`, abpPath: `${this.config.pathPrefix}/abp/${node.id}`, connected: false,
    }
  }
  /** 不读取投递正文的连接计数。
   * @returns 已配置、连接、暂停及失败数量。
   */
  activitySummary(): { configured: number; expected: number; replying: number; connected: number; paused: number; failed: number } {
    const nodes = this.state().nodes
    const active = nodes.filter(node => node.enabled && node.desired !== 'stopped')
      .map(node => ({ node, status: this.nodeStatus(node) }))
    return { configured: nodes.length, expected: active.length, connected: active.filter(value => value.status.connected).length,
      replying: active.filter(value => value.node.desired === 'running' && value.status.connected).length,
      paused: nodes.filter(node => node.desired === 'paused').length, failed: active.filter(value => value.status.state === 'error').length }
  }

  /** 读取不含秘密的节点、路由、身份和历史。
   * @returns 当前目录。
   */
  @Remote('catalog')
  catalog(): ChannelCatalog {
    const state = this.state()
    return structuredClone({
      sessionIds: this.botSessionIds(state),
      nodes: state.nodes, routes: state.routes, bindings: state.bindings, deliveries: state.deliveries.map(item => ({
        ...item, incoming: {
          ...item.incoming, contextToken: '',
        },
      })), statuses: state.nodes.map(node => ({
        ...this.nodeStatus(node), inflight: [...this.active.values()].filter(item => item.nodeId === node.id).length,
      })),
      authorizations: state.nodes.flatMap(node => this.authorizations.get(node.id)?.state ?? []),
      credentialPresence: Object.fromEntries(state.nodes.map(node => [node.id, this.credentialPresence.get(node.id) ?? {}])),
    })
  }
  /** 通过既有 Remote 通道订阅合并的目录快照；关闭迭代器会立即释放订阅。
   * @param signal 订阅生命周期。
   * @returns 包含初始状态及后续变更的快照流。
   */
  @Remote({ mode: 'stream' })
  followCatalog(signal: AbortSignal): AsyncIterable<ChannelCatalog> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    let closed = false
    let pending = true
    let waiting: ((value: IteratorResult<ChannelCatalog>) => void) | undefined
    const changed = (): void => {
      pending = true
      if (waiting) {
        const resolve = waiting
        waiting = undefined
        pending = false
        resolve({ done: false, value: this.catalog() })
      }
    }
    const close = (): void => {
      closed = true
      this.catalogListeners.delete(changed)
      lifetime.removeEventListener('abort', close)
      waiting?.({ done: true, value: undefined })
      waiting = undefined
    }
    this.catalogListeners.add(changed)
    lifetime.addEventListener('abort', close, { once: true })
    if (lifetime.aborted) close()
    const iterator: AsyncIterableIterator<ChannelCatalog> = {
      [Symbol.asyncIterator]() { return this },
      next: async () => {
        if (closed) return { done: true, value: undefined }
        if (pending) { pending = false; return { done: false, value: this.catalog() } }
        return new Promise<IteratorResult<ChannelCatalog>>((resolve) => { waiting = resolve })
      },
      return: () => { close(); return Promise.resolve({ done: true, value: undefined }) },
    }
    return iterator
  }
  /** 读取投递已经拥有的原生图片，临时平台地址与密钥不进入预览。
   * @param id 投递身份。
   * @param kind 入站图片或回复分项。
   * @param index 入站 images 或完整 replyParts 数组中的索引。
   * @param signal 预览请求生命周期。
   * @returns 图片数据 URL 及显示名称。
   */
  @Remote('imagePreview')
  async imagePreview(id: ChannelDeliveryId, kind: 'incoming' | 'reply', index: number, signal: AbortSignal): Promise<{ dataUrl: string; name: string }> {
    const position = z.number().int().nonnegative().parse(index)
    z.enum(['incoming', 'reply']).parse(kind)
    const delivery = this.state().deliveries.find(item => item.id === id)
    const part = delivery?.replyParts?.[position]
    const ref = kind === 'incoming' ? delivery?.incoming.images?.[position] : part?.type === 'image' ? part.attachment : undefined
    if (!ref) throw new ChannelError('media-image-missing')
    const image = await this.ctx.attachments.readImage(ref, AbortSignal.any([signal, this.lifetime.signal]))
    return { dataUrl: `data:${image.ref.mediaType};base64,${Buffer.from(image.data).toString('base64')}`, name: ref.name ?? '' }
  }
  /** 为已保存的微信 Bot 开始一次扫码授权；不会自动启动消息接收。
   * @param id Bot 身份。
   * @returns 二维码已就绪或明确的失败结果。
   */
  @Remote('startAuthorization')
  startAuthorization(id: ChannelNodeId): Promise<ChannelMutationResult> {
    return this.manage(async () => {
      const previous = this.node(id)
      if (previous.platform !== 'weixin_oc' || previous.transport !== 'native')
        return reject('authorization-platform-unsupported')
      await this.stopAuthorization(id)
      await this.stopRuntime(id)
      await this.change((state) => { state.nodes = state.nodes.map(node => node.id === id ? { ...node, desired: 'stopped', revision: node.revision + 1 } : node) })
      const node = this.node(id)
      const operation: WeixinAuthorization = new WeixinAuthorization(node, {
        timeoutMs: this.config.authorizationTimeoutMs, pollIntervalMs: this.config.authorizationPollIntervalMs,
        requestTimeoutMs: this.config.requestTimeoutMs,
        changed: () => { this.catalogChanged() },
        saveToken: async (token) => {
          if (this.closing || operation.cancelled || this.authorizations.get(id) !== operation || this.node(id).revision !== node.revision)
            return false
          await this.ctx.credentials.set(this.secretRef(id, 'bot_token'), token)
          await this.refreshCredentialPresence(id)
          return true
        },
      })
      this.authorizations.set(id, operation)
      this.catalogChanged()
      await operation.start()
      return operation.state.status === 'error' ? reject(operation.state.error) : OK
    })
  }
  /** 停止当前扫码操作；已经提交的凭据保留。
   * @param id Bot 身份。
   * @returns 请求与轮询排空后的结果。
   */
  @Remote('cancelAuthorization')
  cancelAuthorization(id: ChannelNodeId): Promise<ChannelMutationResult> {
    return this.manage(async () => {
      this.node(id)
      await this.stopAuthorization(id)
      return this.authorizations.get(id)?.state.status === 'confirmed' ? { ok: true, code: 'authorization-confirmed' } : OK
    })
  }
  /** 提交微信平台要求的验证码，不将验证码写入目录或磁盘。
   * @param id Bot 身份。
   * @param code 手机端显示的验证码。
   * @returns 当前操作是否接收验证码。
   */
  @Remote('submitAuthorizationCode')
  submitAuthorizationCode(id: ChannelNodeId, code: string): Promise<ChannelMutationResult> {
    return this.manage(() => {
      this.node(id)
      const parsed = z.string().trim().min(1).max(32).parse(code)
      return Promise.resolve(this.authorizations.get(id)?.submitCode(parsed) ? OK : reject('authorization-code-not-requested'))
    })
  }
  /** 乐观锁保存节点；修改会先停止旧连接和执行。
   * @param request 节点及已观察版本。
   * @returns 提交结果。
   */
  @Remote('putNode')
  putNode(request: ChannelNodePut): Promise<ChannelMutationResult> {
    return this.manage(async () => {
      const node = channelNodeSchema.parse(request.node)
      if (node.globalWorkspace) {
        node.cwd = homedir()
        node.permissionPreset = 'read-only'
      }
      if (!isAbsolute(node.cwd))
        return reject('cwd-not-absolute')
      if (node.toolAllow?.some(name => this.ctx.tools.get(name) === undefined))
        return reject('unknown-tool')
      const old = this.state().nodes.find(item => item.id === node.id)
      if ((old?.revision ?? null) !== request.ifRevision)
        return reject('revision-conflict')
      await this.ctx.agentPresets.resolve(node.agentPreset)
      if (this.ctx.permissionPresets.resolve(node.permissionPreset).sandbox !== 'read-only' && node.globalWorkspace)
        return reject('global-workspace-read-only')
      await this.stopAuthorization(node.id)
      this.authorizations.delete(node.id)
      await this.stopRuntime(node.id)
      const stored = {
        ...node, revision: (old?.revision ?? 0) + 1,
      }
      await this.change((state) => { state.nodes = state.nodes.filter(item => item.id !== node.id).concat(stored)
        if (old && (old.agentPreset !== stored.agentPreset || old.cwd !== stored.cwd
          || Boolean(old.globalWorkspace) !== stored.globalWorkspace)) {
          state.bindings = state.bindings.map(binding => binding.targetNodeId === stored.id
            ? { ...binding, sessionId: brandString<SessionId>('atlas-bot-' + randomUUID()) }
            : binding)
        } })
      for (const binding of this.state().bindings.filter(item => item.targetNodeId === node.id)) {
        const agent = this.ctx.agents.get(binding.sessionId)
        if (agent)
          this.bindPolicy(agent, stored)
      }
      this.registerUpgrade(node.id)
      await this.refreshCredentialPresence(node.id)
      if (stored.enabled && stored.desired !== 'stopped')
        await this.startRuntime(stored)
      return OK
    })
  }
  /** 删除已停止节点，不删除其 DSH 会话。
   * @param id 节点。
   * @returns 提交结果。
   */
  @Remote('deleteNode')
  deleteNode(id: ChannelNodeId): Promise<ChannelMutationResult> {
    return this.manage(async () => {
      await this.stopAuthorization(id)
      await this.stopRuntime(id)
      await this.change((state) => {
        state.nodes = state.nodes.filter(item => item.id !== id)
        state.routes = state.routes.filter(item => item.sourceNodeId !== id
                    && item.targetNodeId !== id)
      })
      await this.upgrades.get(id)?.()
      this.upgrades.delete(id)
      for (const field of SECRET_FIELDS)
        await this.ctx.credentials.unset(this.secretRef(id, field))
      this.authorizations.delete(id)
      this.credentialPresence.delete(id)
      this.catalogChanged()
      return OK
    })
  }
  /** 启动、暂停回复或停止连接；暂停保留连接并取消正在执行的消息。
   * @param id 节点。
   * @param desired 目标状态。
   * @returns 提交结果。
   */
  @Remote('control')
  control(id: ChannelNodeId, desired: ChannelNode['desired']): Promise<ChannelMutationResult> {
    return this.manage(async () => {
      z.enum(['running', 'paused', 'stopped']).parse(desired)
      const node = this.node(id)
      if (desired !== 'stopped' && !node.enabled)
        return reject('node-disabled')
      await this.stopAuthorization(id)
      if (desired === 'stopped' || desired === 'running' && this.runtimes.get(id)?.status.state === 'waiting-auth')
        await this.stopRuntime(id)
      await this.change((state) => { state.nodes = state.nodes.map(item => item.id === id ? {
        ...item, desired, revision: item.revision + 1,
      } : item) })
      if (desired === 'paused')
        await this.cancelNodeWork(id)
      if (desired !== 'stopped' && !this.runtimes.has(id))
        await this.startRuntime(this.node(id))
      return OK
    })
  }
  /** 写入凭据服务，从不在目录或诊断中返回秘密。
   * @param request 节点及字段。
   * @returns 提交结果。
   */
  @Remote('putCredentials')
  putCredentials(request: ChannelCredentialsPut): Promise<ChannelMutationResult> {
    return this.manage(async () => {
      this.node(request.nodeId)
      for (const field of [...Object.keys(request.values), ...request.remove])
        if (!SECRET_FIELDS.some(value => value === field))
          return reject('unknown-credential-field')
      await this.stopAuthorization(request.nodeId)
      this.authorizations.delete(request.nodeId)
      for (const [field, value] of Object.entries(request.values))
        if (value !== '')
          await this.ctx.credentials.set(this.secretRef(request.nodeId, field), value)
      for (const field of request.remove)
        await this.ctx.credentials.unset(this.secretRef(request.nodeId, field))
      await this.refreshCredentialPresence(request.nodeId)
      return OK
    })
  }
  /** 仅返回凭据存在与否。
   * @param id 节点。
   * @returns 字段的存在布尔值。
   */
  @Remote('credentialStatus')
  async credentialStatus(id: ChannelNodeId): Promise<Record<string, boolean>> {
    this.node(id)
    await this.refreshCredentialPresence(id)
    return { ...this.credentialPresence.get(id) }
  }
  /** 保存独立路由，目标不可用时依次尝试下一条并回退源 Bot。
   * @param value 路由。
   * @returns 提交结果。
   */
  @Remote('putRoute')
  async putRoute(value: ChannelRoute): Promise<ChannelMutationResult> {
    const route = channelRouteSchema.parse(value)
    this.node(route.sourceNodeId)
    this.node(route.targetNodeId)
    if (route.pattern !== '')
      new RegExp(route.pattern, 'u')
    await this.change((state) => { state.routes = state.routes.filter(item => item.id !== route.id).concat(route) })
    return OK
  }
  /** 删除路由不改变既有 sticky 身份。
   * @param id 路由。
   * @returns 提交结果。
   */
  @Remote('deleteRoute')
  async deleteRoute(id: ChannelRouteId): Promise<ChannelMutationResult> {
    await this.change((state) => { state.routes = state.routes.filter(item => item.id !== id) })
    return OK
  }
  /** 桌面接管取消 Bot，后续渠道输入仍记录到同一会话但不会自动外发。
   * @param key 身份键。
   * @param mode 控制方。
   * @returns 提交结果。
   */
  @Remote('takeover')
  async takeover(key: string, mode: ChannelBinding['mode']): Promise<ChannelMutationResult> {
    z.enum(['bot', 'desktop']).parse(mode)
    if (!this.state().bindings.some(item => item.key === key))
      return reject('binding-not-found')
    await this.change((state) => { state.bindings = state.bindings.map(item => item.key === key ? {
      ...item, mode,
    } : item) })
    if (mode === 'desktop')
      await this.cancelBinding(key)
    return OK
  }
  /** 清理一个渠道身份的历史，不删除其他身份和 DSH 会话。
   * @param key 身份键。
   * @returns 提交结果。
   */
  @Remote('clearHistory')
  async clearHistory(key: string): Promise<ChannelMutationResult> {
    if ([...this.active.values()].some(item => item.bindingKey === key))
      return reject('binding-busy')
    await this.change((state) => { state.deliveries = state.deliveries.filter(item => item.bindingKey !== key) })
    return OK
  }
  /** 明确取消一项入站任务并等待 DSH 到达 idle。
   * @param id 投递身份。
   * @returns 提交结果。
   */
  @Remote('cancel')
  async cancel(id: ChannelDeliveryId): Promise<ChannelMutationResult> {
    const active = this.active.get(id)
    if (!active)
      return reject('delivery-not-active')
    active.controller.abort()
    const item = this.state().deliveries.find(value => value.id === id)
    if (item?.sessionId)
      this.ctx.agents.get(item.sessionId)?.cancel({
        kind: 'user',
      })
    await active.task
    return OK
  }
  /** 使用配置的真实平台服务验证鉴权，不向联系人发消息。
   * @param id 节点。
   * @returns 连接检验结果。
   */
  @Remote('testConnection')
  async testConnection(id: ChannelNodeId): Promise<ChannelMutationResult> {
    const node = this.node(id)
    const secrets = await this.secrets(id)
    const signal = AbortSignal.timeout(this.config.requestTimeoutMs)
    try {
      if (node.transport === 'abp')
        return this.runtimes.get(id)?.socket?.readyState === WebSocket.OPEN ? OK : reject('abp-disconnected')
      if (node.platform === 'qq_official' || node.platform === 'qq_official_webhook') {
        const token = await qqToken(node, secrets, this.config.requestTimeoutMs, signal)
        await platformRequest(node.apiOrigin, '/gateway/bot', {
          headers: {
            Authorization: `QQBot ${token}`,
          },
        }, this.config.requestTimeoutMs, signal)
      }
      else if (node.platform === 'weixin_oc') {
        if (!secrets.bot_token)
          return reject('missing-credential')
        await platformRequest(node.apiOrigin, '/ilink/bot/getconfig', {
          method: 'POST', headers: weixinHeaders(secrets.bot_token), body: JSON.stringify({
            base_info: {
              channel_version: 'atlas',
            },
          }),
        }, this.config.requestTimeoutMs, signal)
      }
      else if (!secrets.token || !secrets.aes_key || node.receiveId === '')
        return reject('missing-credential')
      return {
        ok: true, code: node.platform === 'wecom_ai_bot' ? 'callback-credentials-present' : 'platform-authenticated',
      }
    }
    catch (_error: unknown) {
      return reject('connection-test-failed')
    }
  }
  /** 导出不含凭据和临时协议 token 的稳定 JSON。
   * @param presetIdForTarget 可选的角色标识转换，保持源 Bot 配置原样。
   * @returns 领域备份。
   */
  exportBackup(presetIdForTarget?: (id: string) => string): string {
    const state = this.state()
    return JSON.stringify({
      version: 1, state: channelStateSchema.parse({
        ...state, nodes: presetIdForTarget === undefined ? state.nodes : state.nodes.map(node => ({
          ...node, agentPreset: presetIdForTarget(node.agentPreset),
        })),
        sessionIds: this.botSessionIds(state), cursors: {}, deliveries: state.deliveries.map(item => ({
          ...item, incoming: {
            ...item.incoming, contextToken: '',
          },
        })),
      }),
    })
  }
  /** 校验备份但不改变当前状态。
   * @param document JSON 文档。
   * @param forRestore 同时预检空领域或幂等恢复条件。
   */
  validateBackup(document: string, forRestore: boolean = false): void {
    const restored = this.restoredState(document)
    if (forRestore)
      this.assertRestorable(this.state(), restored)
  }
  /** 只向空领域恢复，匹配同一归一化数据时重试幂等；所有连接保持停止。
   * @param document 已预览备份。
   * @returns 持久提交后完成。
   */
  restoreBackup(document: string): Promise<void> {
    return this.manage(async () => {
      const normalized = this.restoredState(document)
      await this.change((state) => {
        this.assertRestorable(state, normalized)
        Object.assign(state, normalized)
      }, true)
      for (const node of normalized.nodes)
        this.registerUpgrade(node.id)
    })
  }
  private assertRestorable(state: ChannelState, normalized: ChannelState): void {
    if (isDeepStrictEqual(state, normalized))
      return
    if (state.nodes.length
      || state.routes.length
      || state.bindings.length
      || state.deliveries.length
      || state.seen.length
      || (state.sessionIds?.length ?? 0)
      || Object.keys(state.cursors).length)
      throw new ChannelError('restore-nonempty-domain')
  }
  private restoredState(document: string): ChannelState {
    const restored = this.backupState(document)
    return {
      ...restored, sessionIds: this.botSessionIds(restored), cursors: {}, nodes: restored.nodes.map(node => ({
        ...node, desired: 'stopped', autostart: false,
      })), deliveries: restored.deliveries.map(item => ({
        ...item, incoming: {
          ...item.incoming, contextToken: '',
        }, ...(['received', 'running', 'delivering'].includes(item.status) ? {
          status: 'unknown' as const, error: 'interrupted-restore',
          ...(item.replyParts === undefined ? {} : { replyParts: this.interruptedParts(item.replyParts) }),
        } : {}),
      })),
    }
  }
  private backupState(document: string): ChannelState {
    const parsed = z.object({
      version: z.literal(1), state: channelStateSchema,
    }).strict().parse(JSON.parse(document))
    if (parsed.state.deliveries.some(item => item.incoming.contextToken !== ''))
      throw new ChannelError('backup-contains-context-token')
    const ids = new Set(parsed.state.nodes.map(node => node.id))
    if (ids.size !== parsed.state.nodes.length
      || parsed.state.routes.some(route => !ids.has(route.sourceNodeId)
      || !ids.has(route.targetNodeId))
      || parsed.state.bindings.some(binding => !ids.has(binding.sourceNodeId)
      || !ids.has(binding.targetNodeId)))
      throw new ChannelError('backup-invalid-reference')
    return parsed.state
  }
  private secretRef(id: ChannelNodeId, field: string) { return credentialRef(`ATLAS_CHANNEL_${createHash('sha256').update(id).digest('hex').toUpperCase()}_${field.toUpperCase()}`) }
  private async secrets(id: ChannelNodeId): Promise<ChannelSecrets> {
    const entries = await Promise.all(SECRET_FIELDS.map(async field => [field, (await this.ctx.credentials.resolve(this.secretRef(id, field)))?.value ?? ''] as const))
    return Object.fromEntries(entries)
  }
  private async startRuntime(node: ChannelNode): Promise<void> {
    if (this.closing || !node.enabled)
      return
    const runtime: NodeRuntime = {
      controller: new AbortController(), native: undefined, socket: undefined, traces: new Map(), pending: new Map(), status: {
        ...this.nodeStatus(node), state: 'connecting', error: '', connected: false,
      },
    }
    this.runtimes.set(node.id, runtime)
    this.catalogChanged()
    if (node.transport === 'abp') {
      this.setRuntimeStatus(node.id, (await this.secrets(node.id)).abp_token ? 'connecting' : 'waiting-auth')
      return
    }
    const secrets = await this.secrets(node.id)
    if (node.platform === 'wecom_ai_bot' && (!secrets.token || !secrets.aes_key || node.receiveId === '') || node.platform === 'qq_official_webhook' && (!secrets.secret || node.publicKey === '')) {
      this.setRuntimeStatus(node.id, 'waiting-auth')
      return
    }
    runtime.native = new NativeConnection(node, {
      secrets: () => this.secrets(node.id),
      incoming: async (payload) => {
        if (node.platform === 'weixin_oc') {
          if (payload.message_type !== undefined && payload.message_type !== 1) return
          const messageId = textOf(payload.message_id ?? payload.msg_id)
          const conversation = textOf(payload.from_user_id)
          const seen = brandString<ChannelDeliveryId>(createHash('sha256').update(JSON.stringify([node.id, conversation, messageId])).digest('hex'))
          if (this.state().seen.includes(seen)) return
          const images = await this.media.receive(payload, runtime.controller.signal)
          await this.receive(node.id, normalizeIncoming(node.platform, payload, images))
        }
        else await this.receive(node.id, normalizeIncoming(node.platform, payload))
      },

      status: (state, error = '') => { if (this.runtimes.get(node.id) === runtime) this.setRuntimeStatus(node.id, state, error) },
      cursor: () => this.state().cursors[node.id] ?? '', saveCursor: async (value) => {
        if (this.state().cursors[node.id] !== value)
          await this.change((state) => { state.cursors[node.id] = value })
      },
      requestTimeoutMs: this.config.requestTimeoutMs, retryMinMs: this.config.retryMinMs, retryMaxMs: this.config.retryMaxMs,
    })
    runtime.native.start()
  }
  private async stopRuntime(id: ChannelNodeId): Promise<void> {
    const runtime = this.runtimes.get(id)
    if (runtime) {
      runtime.controller.abort()
      runtime.socket?.terminate()
      for (const value of runtime.pending.values()) {
        clearTimeout(value.timer)
        value.reject(new ChannelError('node-stopped'))
      }
      runtime.pending.clear()
    }
    await runtime?.native?.stop()
    await this.cancelNodeWork(id)
    for (const key of this.callbackFinals.keys()) {
      if (this.state().deliveries.find(item => item.id === key)?.nodeId === id) this.callbackFinals.delete(key)
    }
    if (this.runtimes.delete(id))
      this.catalogChanged()
  }
  private async cancelNodeWork(id: ChannelNodeId): Promise<void> {
    const tasks = [...this.active.values()].filter(item => item.nodeId === id
            || this.state().bindings.some(binding => binding.key === item.bindingKey
                && binding.targetNodeId === id))
    for (const item of tasks) {
      item.controller.abort()
      const delivery = this.state().deliveries.find(value => this.active.get(value.id) === item)
      if (delivery?.sessionId)
        this.ctx.agents.get(delivery.sessionId)?.cancel({
          kind: 'hook', reason: 'channel-stopped',
        }, { keepInbox: this.closing })
    }
    await Promise.allSettled(tasks.map(item => item.task))
  }
  private async cancelBinding(key: string): Promise<void> {
    const tasks = [...this.active.values()].filter(item => item.bindingKey === key)
    for (const item of tasks)
      item.controller.abort()
    const binding = this.state().bindings.find(item => item.key === key)
    if (binding)
      this.ctx.agents.get(binding.sessionId)?.cancel({
        kind: 'user',
      })
    await Promise.allSettled(tasks.map(item => item.task))
  }
  private route(source: ChannelNode, incoming: ChannelIncoming, existing: ChannelBinding | undefined): ChannelNode {
    const usable = (id: ChannelNodeId) => this.state().nodes.find(node => node.id === id && node.enabled && node.desired === 'running')
    if (existing) {
      const sticky = usable(existing.targetNodeId)
      if (sticky)
        return sticky
    }
    for (const route of [...this.state().routes].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))) {
      if (!route.enabled || route.sourceNodeId !== source.id || route.conversation !== '' && route.conversation !== incoming.conversation || route.sender !== '' && route.sender !== incoming.sender || route.pattern !== '' && !new RegExp(route.pattern, 'u').test(incoming.text))
        continue
      const target = usable(route.targetNodeId)
      if (target)
        return target
    }
    const fallback = usable(source.id)
    if (!fallback)
      throw new ChannelError('no-available-route')
    return fallback
  }
  /** 已鉴权的协议适配器入口；幂等键在执行与确认之前持久化。
   * @param nodeId 源节点。
   * @param raw 规范消息。
   * @returns 持久投递身份，重复输入保留原身份。
   */
  async receive(nodeId: ChannelNodeId, raw: ChannelIncoming): Promise<ChannelDeliveryId> {
    const incoming = channelIncomingSchema.parse(raw)
    const source = this.node(nodeId)
    const runtime = this.runtimes.get(nodeId)
    if (this.closing || !runtime || runtime.controller.signal.aborted || source.desired === 'stopped' || !source.enabled)
      throw new ChannelError('node-not-running')
    const id = deliveryId(nodeId, incoming)
    if (this.state().seen.includes(id))
      return id
    const key = bindingKey(nodeId, incoming.conversation)
    const approvalReply = isApprovalReply(incoming.text)
    const admitted = await this.change((state) => {
      if (state.seen.includes(id))
        return false
      const current = state.nodes.find(node => node.id === nodeId)
      if (!current || !current.enabled || current.desired === 'stopped')
        throw new ChannelError('node-not-running')
      if (!approvalReply && current.desired !== 'paused' && state.deliveries.filter(item => item.nodeId === nodeId && ['received', 'running', 'delivering'].includes(item.status)).length >= current.maxInflight)
        throw new ChannelError('max-inflight')
      state.seen.push(id)
      const previous = state.bindings.find(item => item.key === key)
      const target = current.desired === 'paused' ? state.nodes.find(node => node.id === previous?.targetNodeId) ?? current : this.route(current, incoming, previous)
      const binding: ChannelBinding = previous && previous.targetNodeId === target.id ? previous : {
        key, sourceNodeId: nodeId, targetNodeId: target.id, conversation: incoming.conversation, sessionId: brandString<SessionId>('atlas-bot-' + randomUUID()), mode: previous?.mode ?? 'bot',
      }
      state.bindings = state.bindings.filter(item => item.key !== key).concat(binding)
      const now = Date.now()
      state.deliveries.push({
        id, nodeId, incoming: {
          ...structuredClone(incoming), contextToken: '',
        }, bindingKey: key, sessionId: binding.sessionId, status: current.desired === 'paused' ? 'desktop' : approvalReply ? 'running' : 'received', response: '', receipt: '', error: current.desired === 'paused' ? 'reply-paused' : '', createdAt: now, updatedAt: now,
      })
      const settled = state.deliveries.filter(item => !['received', 'running', 'delivering'].includes(item.status))
      const discard = new Set(settled.slice(0, Math.max(0, state.deliveries.length - this.config.maxHistory)).map(item => item.id))
      state.deliveries = state.deliveries.filter(item => !discard.has(item.id))
      return true
    })
    if (!admitted)
      return id
    if (this.state().deliveries.find(item => item.id === id)?.error === 'reply-paused')
      return id
    const controller = new AbortController()
    const prior = approvalReply ? Promise.resolve() : this.bindingTails.get(key) ?? Promise.resolve()
    const task = prior.catch(() => { }).then(() => {
      const signal = AbortSignal.any([controller.signal, runtime.controller.signal])
      return approvalReply ? this.executeApprovalReply(id, nodeId, incoming, signal) : this.execute(id, incoming, signal)
    }).catch(async (error: unknown) => { const uncertain = this.state().deliveries.find(item => item.id === id)?.status === 'delivering'
      && !(error instanceof ChannelError && ['platform-rejected', 'platform-auth-expired'].includes(error.code))
    if (error instanceof ChannelError && error.code === 'platform-auth-expired') await this.authenticationExpired(nodeId)
    const inboxUnconfirmed = error instanceof ChannelError && error.code === 'manual-inbox-unavailable'
    await this.updateDelivery(id, {
      status: uncertain || inboxUnconfirmed ? 'unknown' : controller.signal.aborted || runtime.controller.signal.aborted ? 'cancelled' : 'failed', error: uncertain ? 'delivery-outcome-unknown' : error instanceof ChannelError ? error.code : 'execution-failed',
    }) }).finally(() => {
      for (const reply of this.approvalReplyIds.get(id) ?? []) this.callbackPrompts.delete(reply)
      this.approvalReplyIds.delete(id); this.callbackPrompts.delete(id); this.active.delete(id); if (this.bindingTails.get(key) === task)
        this.bindingTails.delete(key); this.catalogChanged() })
    this.active.set(id, {
      nodeId, bindingKey: key, controller, task,
    })
    if (!approvalReply) this.bindingTails.set(key, task)
    return id
  }
  private async executeApprovalReply(id: ChannelDeliveryId, nodeId: ChannelNodeId,
    incoming: ChannelIncoming, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const binding = this.state().bindings.find(item => item.key === bindingKey(nodeId, incoming.conversation))
    if (binding?.mode === 'bot' && this.node(nodeId).desired === 'running'
      && this.node(binding.targetNodeId).desired === 'running' && this.approvals.respond(nodeId, incoming)) return
    const response = '审批编号已失效或与当前发起人、会话不匹配。请复制当前审批消息中的“确认 编号”或“拒绝 编号”指令。'
    await this.updateDelivery(id, { status: 'delivering', response })
    const node = this.node(nodeId)
    if (node.transport === 'native' && node.platform === 'wecom_ai_bot') return
    const receipt = await this.sendBotText(id, node, incoming, response, signal, 1)
    await this.updateDelivery(id, { status: 'delivered', receipt })
  }
  private async sendBotText(id: ChannelDeliveryId, node: ChannelNode, incoming: ChannelIncoming,
    text: string, signal: AbortSignal, sequence: number): Promise<string> {
    if (node.transport === 'abp') return this.sendAbp(node.id, id, incoming, text, signal)
    if (node.platform !== 'wecom_ai_bot') return sendNative(node, incoming, text, await this.secrets(node.id), this.config.requestTimeoutMs, signal, sequence)
    await this.updateDelivery(id, { response: text })
    signal.throwIfAborted()
    let cancel = () => {}
    try {
      return await new Promise<string>((resolve, reject) => {
        cancel = () => { reject(new ChannelError('delivery-cancelled')) }
        this.callbackPrompts.set(id, { text, receipt: resolve })
        signal.addEventListener('abort', cancel, { once: true })
      })
    }
    finally { signal.removeEventListener('abort', cancel) }
  }
  private async updateDelivery(id: ChannelDeliveryId, patch: Partial<ChannelDelivery>): Promise<void> {
    const replies = this.approvalReplyIds.get(id)
    const replyPatch = {
      ...(patch.status === undefined ? {} : { status: patch.status }),
      ...(patch.response === undefined ? {} : { response: patch.response }),
      ...(patch.receipt === undefined ? {} : { receipt: patch.receipt }),
      ...(patch.error === undefined ? {} : { error: patch.error }),
    }
    await this.change((state) => {
      state.deliveries = state.deliveries.map(item => item.id === id ? {
        ...item,
        ...structuredClone(patch),
        updatedAt: Date.now(),
      } : replies?.has(item.id) ? { ...item, ...replyPatch, updatedAt: Date.now() } : item)
    })
  }
  private interruptedParts(parts: readonly ChannelReplyPart[]): ChannelReplyPart[] {
    return parts.map(part => part.status === 'sending' ? { ...part, status: 'unknown', error: 'delivery-outcome-unknown' }
      : part.status === 'pending' ? { ...part, status: 'cancelled', error: 'reply-not-sent' } : part)
  }
  private async authenticationExpired(id: ChannelNodeId): Promise<void> {
    const runtime = this.runtimes.get(id)
    await runtime?.native?.stop()
    if (runtime && this.runtimes.get(id) === runtime) this.setRuntimeStatus(id, 'waiting-auth', 'platform-auth-expired')
  }
  private bindPolicy(agent: Agent, node: ChannelNode): void {
    const previous = this.policies.get(agent.id)
    if (previous?.agent === agent) {
      previous.update(node)
      return
    }
    let releaseTools = () => {}
    const update = (next: ChannelNode): void => {
      const releaseNext = next.toolAllow === null ? () => {} : agent.ctx.tools.restrict({ allow: next.toolAllow })
      releaseTools()
      releaseTools = releaseNext
    }
    const dispose = agent.ctx.effect(() => {
      update(node)
      const releasePersona = agent.ctx.systemPrompt.section({
        name: 'atlas-channel-persona',
        order: agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'),
        text: () => this.state().nodes.find(item => item.id === node.id)?.persona ?? '',
        interpolate: false,
      })
      const releaseWorkspace = agent.ctx.systemPrompt.section({
        name: 'atlas-channel-workspace',
        order: agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'),
        text: () => this.state().nodes.find(item => item.id === node.id)?.globalWorkspace
          ? 'This Bot uses a global read-only workspace. You may read files and directories accessible to the current OS user anywhere on this computer, including outside the current working directory. Use absolute paths for other directories. New conversations start in the home directory. Do not modify files.'
          : '',
        interpolate: false,
      })
      return () => { releaseWorkspace(); releasePersona(); releaseTools() }
    })
    if (previous)
      void Promise.resolve(previous.dispose()).catch((error: unknown) => { this.ctx.logger.error(error) })
    this.policies.set(agent.id, { agent, dispose, update })
  }
  private async ensureAgent(binding: ChannelBinding, node: ChannelNode, signal: AbortSignal): Promise<Agent> {
    const permissionPreset = node.globalWorkspace ? 'read-only' : node.permissionPreset
    if (node.globalWorkspace && this.ctx.permissionPresets.resolve(permissionPreset).sandbox !== 'read-only')
      throw new ChannelError('global-workspace-read-only')
    const live = this.ctx.agents.get(binding.sessionId)
    if (live) {
      await live.whenIdle()
      signal.throwIfAborted()
      this.ctx.permissionPresets.set(live.session, permissionPreset)
      live.model.select({ provider: node.provider, model: node.model })
      this.bindPolicy(live, node)
      return live
    }
    const preset = await this.ctx.agentPresets.resolve(node.agentPreset)
    const setup = async (agentCtx: Context) => {
      await this.ctx.agentPresets.mount(agentCtx, preset.id)
    }
    const options = {
      agentOptions: {
        provider: node.provider, model: node.model, keepInboxOnDispose: true,
      }, setup, signal,
    }
    const stored = await this.ctx.sessionPersistence.stat(binding.sessionId)
    const handle = stored ? await this.ctx.agents.resume({
      resumeSessionId: binding.sessionId,
      ...options,
    }) : await this.ctx.agents.create({
      sessionId: binding.sessionId,
      meta: {
        cwd: node.globalWorkspace ? homedir() : node.cwd,
        agentPreset: preset.id,
      },
      ...options,
    })
    this.handles.set(binding.sessionId, handle)
    this.ctx.permissionPresets.set(handle.agent.session, permissionPreset)
    if (!stored) {
      if (!node.globalWorkspace) {
        const workspace = await this.ctx.workspaceRegistry.create(node.cwd)
        await workspace.attachSession(binding.sessionId)
      }
      this.ctx.sessionTitle.rename(handle.agent.session, `Bot · ${node.name}`)
    }
    return handle.agent
  }
  private queueManualDelivery(agent: Agent, delivery: ChannelDelivery): void {
    const { incoming, nodeId, id } = delivery
    agent.send(createUserMessage({
      content: messageContent(incoming),
      source: { kind: 'atlas-channel', nodeId, deliveryId: id, sender: incoming.sender, conversation: incoming.conversation },
    }), 'next-turn', false)
  }
  private async flushManualQueue(agent: Agent): Promise<void> {
    let flushed: boolean
    try { flushed = await this.ctx.sessions.flush(agent.session) }
    catch (cause: unknown) {
      this.ctx.logger.error('atlas-channels: manual inbox persistence could not be confirmed', cause)
      throw new ChannelError('manual-inbox-unavailable', { cause })
    }
    if (!flushed) throw new ChannelError('manual-inbox-unavailable')
  }
  private async recoverManualDeliveries(agent: Agent, signal: AbortSignal | undefined): Promise<void> {
    const pendingOf = (state: ChannelState) => state.deliveries.filter(delivery => delivery.sessionId === agent.id
      && isPendingManualDelivery(state, delivery) && !this.active.has(delivery.id))
    const initialIds = new Set(pendingOf(this.state()).map(delivery => delivery.id))
    if (initialIds.size === 0) return

    const saved = new Set<ChannelDeliveryId>()
    const options = signal === undefined ? undefined : { signal }
    const reader = await this.ctx.sessionPersistence.open(agent.id, 'read', options)
    try {
      const { events } = await reader.read(reader.inheritedEventCount, undefined, options)
      for (const event of events) {
        if (event.type !== 'agent/inbox/spliced') continue
        for (const message of event.data.inserted) {
          if (message.source.kind === 'atlas-channel' && initialIds.has(message.source.deliveryId)) saved.add(message.source.deliveryId)
        }
      }
    } finally { await reader.close() }
    signal?.throwIfAborted()

    const pending = pendingOf(this.state()).filter(delivery => initialIds.has(delivery.id))
    // 已落盘的入队即完成交接，即使该消息后来已领取或被所有者删除。
    for (const delivery of pending) {
      if (!saved.has(delivery.id)) this.queueManualDelivery(agent, delivery)
    }
    if (pending.length === 0) return
    await this.flushManualQueue(agent)
    const ids = new Set(pending.map(delivery => delivery.id))
    await this.change((state) => {
      state.deliveries = state.deliveries.map(delivery => delivery.status === 'received' && ids.has(delivery.id)
        ? { ...delivery, status: 'desktop', updatedAt: Date.now() } : delivery)
    })
  }
  private async execute(id: ChannelDeliveryId, incoming: ChannelIncoming, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const delivery = this.state().deliveries.find(item => item.id === id)
    if (!delivery)
      throw new ChannelError('delivery-not-found')
    const binding = this.state().bindings.find(item => item.key === delivery.bindingKey)
    if (!binding)
      throw new ChannelError('binding-not-found')
    const node = this.node(binding.targetNodeId)
    if (this.node(delivery.nodeId).desired === 'paused' || node.desired === 'paused') {
      await this.updateDelivery(id, { status: 'desktop', error: 'reply-paused' })
      return
    }
    if ((incoming.images?.length ?? 0) > 0) {
      const model = await this.ctx.llm.resolveModelInfo(node.provider, node.model, signal)
      if (!model.inputModalities?.includes('image')) {
        await this.updateDelivery(id, { status: 'failed', error: 'image-model-unavailable' })
        return
      }
    }
    const agent = await this.ensureAgent(binding, node, signal)
    signal.throwIfAborted()
    if (binding.mode === 'desktop') {
      this.queueManualDelivery(agent, delivery)
      await this.flushManualQueue(agent)
      await this.updateDelivery(id, { status: 'desktop' })
      return
    }
    const content = messageContent(incoming)
    await this.updateDelivery(id, {
      status: 'running',
    })
    let response = ''
    let responseImages: ImageAttachmentRef[] = []
    const presented: string[] = []
    let reason: TurnEndReason | undefined
    const belongsToBot = (candidate: Agent): boolean => {
      if (candidate === agent) return true
      if (this.host !== undefined) return this.host.belongsTo(candidate, agent)
      let current: Agent | undefined = candidate
      const live = this.ctx.agents.list()
      while (current !== undefined) {
        if (current === agent) return true
        const child: Agent = current
        current = live.find(parent => this.ctx.agents.isOwnedBy(child.id, parent))
      }
      return false
    }
    let deliveryTurn = false
    const releaseClaim = agent.ctx.on('agent/inbox/claimed', ({ agent: owner, message }) => {
      if (owner === agent && message.source.kind === 'atlas-channel' && message.source.deliveryId === id) deliveryTurn = true
    })
    const toolArguments = new Map<string, string>()
    const unsubscribe = this.ctx.on('session/event', (session, event) => {
      if (event.type === 'tool/call') {
        const caller = this.ctx.agents.get(session.id)
        if (caller !== undefined && belongsToBot(caller))
          toolArguments.set(JSON.stringify([session.id, event.data.callId]), event.data.arguments)
      }
      if (event.type === 'tool/result') toolArguments.delete(JSON.stringify([session.id, event.data.message.toolCallId]))
      if (session.id !== agent.id) return
      if (event.type === 'turn/start') deliveryTurn = false
      if (!deliveryTurn) return
      if (event.type === 'assistant/message') {
        response = event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('')
        responseImages = event.data.message.content.filter(block => block.type === 'image').map(block => block.attachment)
      }
      if (event.type === 'deliverables/presented')
        presented.push(...event.data.files.map(file => file.path))
      if (event.type === 'turn/end') {
        reason = event.data.reason
        deliveryTurn = false
      }
    })
    const cancel = () =>{  agent.cancel({
      kind: 'hook', reason: 'channel-cancelled',
    }, { keepInbox: this.closing }) }
    signal.addEventListener('abort', cancel, {
      once: true,
    })
    let replyIncoming = incoming
    let replyId = id
    const replyIds = new Set<ChannelDeliveryId>()
    this.approvalReplyIds.set(id, replyIds)
    const sequences = new Map<ChannelDeliveryId, number>()
    const nextSequence = (target: ChannelDeliveryId): number => {
      const sequence = (sequences.get(target) ?? 0) + 1
      sequences.set(target, sequence)
      return sequence
    }
    let sendTail = Promise.resolve('')
    const askApproval = (detail: string, requestSignal?: AbortSignal) => this.approvals.ask({
      nodeId: delivery.nodeId, incoming, detail, timeoutMs: this.config.approvalTimeoutMs,
      signal: requestSignal === undefined ? signal : AbortSignal.any([signal, requestSignal]),
      send: (text, promptSignal) => {
        const target = replyId
        const recipient = replyIncoming
        const sending = sendTail.catch((_error: unknown) => '').then(() => this.sendBotText(target, this.node(delivery.nodeId), recipient, text, promptSignal, nextSequence(target)))
        sendTail = sending
        return sending
      },
      onReply: (reply) => {
        replyIncoming = reply
        replyId = deliveryId(delivery.nodeId, reply)
        replyIds.add(replyId)
      },
    })
    const releaseQuestions = agent.ctx.on('user-questions/request', async (request) => {
      if (!deliveryTurn) throw new UserQuestionError('The originating Bot delivery is no longer active.', 'CHANNEL_INTERACTION_UNAVAILABLE')
      const question = request.questions[0]
      if (request.questions.length === 1 && question?.intent?.kind === 'approval') {
        const intent = question.intent
        const outcome = await askApproval([question.question, question.detail ?? ''].join('\n'), request.signal)
        if (outcome === 'cancelled' || outcome === 'unavailable') throw new UserQuestionError('Bot approval was cancelled, expired, or could not be delivered', 'CHANNEL_APPROVAL_UNAVAILABLE')
        return { answers: [{ id: question.id, selected: [outcome === 'allowed-once' ? intent.approve : intent.reject] }] }
      }
      throw new UserQuestionError(
        'Interactive forms are unavailable in this Bot conversation. Ask for missing information or list choices in your final text reply, then wait for the next user message. Permission approvals are presented directly in this Bot and require the original user to confirm or reject the approval ID.',
        'CHANNEL_INTERACTION_UNAVAILABLE',
      )
    }, { prepend: true })
    const releaseApproval = this.ctx.on('approval/request', (request, next) => {
      if (!belongsToBot(request.agent)) return next()
      if (!deliveryTurn) return Promise.resolve('unavailable' as const)
      const args = request.callId === undefined ? undefined : toolArguments.get(JSON.stringify([request.agent.id, request.callId]))
      const argumentsText = args === undefined ? '' : `\n参数：${args}`
      return askApproval(`工具：${request.toolName}\n原因：${request.reason ?? '此操作需要额外权限。'}${argumentsText}`, request.signal)
    }, { prepend: true })
    const releaseInteractionPrompt = agent.ctx.systemPrompt.section({
      name: 'atlas-channel-interaction',
      order: agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'),
      text: 'The user is talking to you through a Bot. Ask for missing information and offer choices in your final text reply, then wait for the next user message. Do not call ask_user_question for ordinary clarification. Permission approvals are delivered directly in this Bot: the original user confirms or rejects the displayed approval ID for that action only. Wait for the approval result; never infer a permission grant from ordinary chat text, silence, cancellation, or timeout.',
      interpolate: false,
    })
    try {
      agent.followup(createUserMessage({
        content, source: {
          kind: 'atlas-channel', nodeId: delivery.nodeId, deliveryId: id, sender: incoming.sender, conversation: incoming.conversation,
        },
      }))
      await agent.whenIdle()
      signal.throwIfAborted()
      if (reason?.kind !== 'completed')
        throw new ChannelError('agent-turn-not-completed')
      if (response.trim() === '' && responseImages.length === 0 && presented.length === 0)
        throw new ChannelError('empty-agent-response')
      if (this.state().bindings.find(item => item.key === binding.key)?.mode !== 'bot') {
        await this.updateDelivery(id, {
          status: 'desktop', response,
        })
        return
      }
      const source = this.node(delivery.nodeId)
      if (responseImages.length > 0 || presented.length > 0) {
        if (source.platform !== 'weixin_oc' || source.transport !== 'native') {
          await this.updateDelivery(id, { status: 'failed', error: 'media-platform-unsupported' })
          return
        }
        const images = await this.replyImages(agent, responseImages, presented, signal)
        await this.deliverImages(id, source, replyIncoming, response, images, signal)
        return
      }
      signal.throwIfAborted()
      if (source.transport === 'native' && source.platform === 'wecom_ai_bot') {
        this.callbackPrompts.delete(replyId)
        this.callbackFinals.set(replyId, [...new Set([id, ...replyIds])])
        await this.updateDelivery(id, { status: 'delivering', response })
        return
      }
      await this.updateDelivery(id, { status: 'delivering', response })
      const receipt = await this.sendBotText(replyId, source, replyIncoming, response, signal, nextSequence(replyId))
      await this.updateDelivery(id, {
        status: 'delivered', receipt,
      })
    }
    finally {
      releaseClaim()
      releaseInteractionPrompt()
      releaseApproval()
      releaseQuestions()
      unsubscribe()
      signal.removeEventListener('abort', cancel)
    }
  }
  private async replyImages(agent: Agent, existing: readonly ImageAttachmentRef[],
    presented: readonly string[], signal: AbortSignal): Promise<ImageAttachmentRef[]> {
    const images = new Map(existing.map(image => [image.attachmentId, image]))
    const limit = this.ctx.attachments.imageLimits.maxImagesPerMessage
    if (images.size + new Set(presented).size > limit)
      throw new ChannelError('media-too-many-images')
    for (const path of new Set(presented)) {
      try {
        const fs = agent.ctx.get('fs')
        if (!fs) throw new ChannelError('media-file-unavailable')
        const cwd = agent.session.header.cwd
        const target = await fs.resolve(path, { ...(cwd === undefined ? {} : { cwd }), signal })
        const data = await fs.readBytes(target, signal, this.config.mediaMaxBytes)
        const name = path.split(/[\\/]/).at(-1)
        const ref = await this.ctx.attachments.saveImage({
          data, mediaType: imageMediaType(data), ...(name === undefined ? {} : { name }),
        })
        images.set(ref.attachmentId, ref)
      }
      catch (error: unknown) {
        if (signal.aborted || error instanceof ChannelError) throw error
        throw new ChannelError('media-file-unavailable', { cause: error })
      }
    }
    return [...images.values()]
  }
  private async deliverImages(id: ChannelDeliveryId, node: ChannelNode, incoming: ChannelIncoming,
    response: string, images: readonly ImageAttachmentRef[], signal: AbortSignal): Promise<void> {
    const cancelled = () => signal.aborted
    const parts: ChannelReplyPart[] = [
      ...(response.trim() === '' ? [] : [{ type: 'text' as const, status: 'pending' as const, receipt: '', error: '' }]),
      ...images.map(attachment => ({ type: 'image' as const, attachment, status: 'pending' as const, receipt: '', error: '' })),
    ]
    await this.updateDelivery(id, { status: 'delivering', response, replyParts: parts })
    for (const [index, part] of parts.entries()) {
      if (cancelled() || this.node(node.id).desired !== 'running'
        || this.state().bindings.find(binding => binding.key === this.state().deliveries.find(item => item.id === id)?.bindingKey)?.mode !== 'bot') {
        for (const pending of parts.slice(index)) { pending.status = 'cancelled'; pending.error = 'delivery-cancelled' }
        await this.updateDelivery(id, { status: 'cancelled', error: 'delivery-cancelled', replyParts: parts })
        return
      }
      part.status = 'sending'
      await this.updateDelivery(id, { replyParts: parts })
      try {
        const secrets = await this.secrets(node.id)
        part.receipt = part.type === 'image' ? await this.media.send(node, incoming, part.attachment, secrets, signal)
          : await sendNative(node, incoming, response, secrets, this.config.requestTimeoutMs, signal, 1)
        part.status = 'delivered'
        await this.updateDelivery(id, { replyParts: parts })
      }
      catch (error: unknown) {
        const code = error instanceof ChannelError ? error.code : 'media-transfer-failed'
        const unknown = code === 'media-send-outcome-unknown'
          || part.type === 'text' && !['platform-rejected', 'platform-auth-expired', 'missing-credential-or-context', 'empty-response'].includes(code)
        if (code === 'platform-auth-expired') await this.authenticationExpired(node.id)
        part.status = unknown ? 'unknown' : cancelled() ? 'cancelled' : 'failed'
        part.error = unknown ? 'delivery-outcome-unknown' : code
        for (const pending of parts.slice(index + 1)) { pending.status = 'cancelled'; pending.error = 'reply-not-sent' }
        await this.updateDelivery(id, { status: unknown ? 'unknown' : cancelled() ? 'cancelled' : 'failed', error: part.error, replyParts: parts,
          receipt: JSON.stringify(parts.filter(item => item.status === 'delivered').map(item => item.receipt)) })
        return
      }
    }
    await this.updateDelivery(id, { status: 'delivered', receipt: JSON.stringify(parts.map(part => part.receipt)), replyParts: parts })
  }
  private registerUpgrade(id: ChannelNodeId): void {
    if (this.upgrades.has(id))
      return
    // ABP 在升级前检查此节点的 Bearer 凭据。
    const route: WebUpgradeRoute & { auth: 'anonymous' } = {
      path: `${this.config.pathPrefix}/abp/${id}`, auth: 'anonymous', handler: async (request, socket, head) => {
        const runtime = this.runtimes.get(id)
        const node = this.node(id)
        const secret = (await this.secrets(id)).abp_token
        if (node.transport !== 'abp' || !runtime || runtime.controller.signal.aborted || secret === '' || typeof request.headers.authorization !== 'string' || !equalSecret(request.headers.authorization, `Bearer ${secret}`) || runtime.socket !== undefined) {
          socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
          return
        }
        this.abpServer.handleUpgrade(request, socket, head, (ws) =>{  this.acceptAbp(node, runtime, ws) })
      },
    }
    const dispose = this.ctx.effect(() => this.ctx.webServer.registerUpgrade(route))
    this.upgrades.set(id, dispose)
  }
  private envelope(type: string, nodeId: ChannelNodeId, payload: PlatformObject, traceId: string = randomUUID()): PlatformObject {
    return {
      version: 'abp/1.0', type, message_id: randomUUID(), trace_id: traceId, timestamp: new Date().toISOString(), source: 'atlas.runtime', target: nodeId, payload, requires_ack: false,
    }
  }
  private acceptAbp(node: ChannelNode, runtime: NodeRuntime, socket: WebSocket): void {
    runtime.socket = socket
    runtime.status.connected = false
    let hello = false
    let pong = true
    const timer = setInterval(() => { if (!pong) {
      socket.terminate()
      return
    } pong = false; socket.ping() }, this.config.heartbeatMs)
    const timeout = setTimeout(() => { if (!hello)
      socket.terminate() }, this.config.requestTimeoutMs)
    socket.on('pong', () => { pong = true })
    socket.on('message', (data) => {
      const work = async () => {
        if ((Array.isArray(data) ? data.reduce((sum, item) => sum + item.length, 0) : data.byteLength) > this.config.maxBodyBytes)
          throw new ChannelError('frame-too-large')
        const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data
        const frame = parsePlatformJson(bytes.toString('utf8'))
        if (frame.version !== 'abp/1.0' || frame.target !== node.id || typeof frame.trace_id !== 'string' || frame.trace_id === '')
          throw new ChannelError('invalid-abp-envelope')
        const timestamp = Date.parse(textOf(frame.timestamp))
        if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > this.config.replayWindowMs)
          throw new ChannelError('stale-abp-envelope')
        const payload = optionalObject(frame.payload)
        if (frame.type === 'hello') {
          hello = true
          clearTimeout(timeout)
          this.setRuntimeStatus(node.id, 'ready')
          socket.send(JSON.stringify(this.envelope('hello_ack', node.id, {
            accepted: true, protocol_version: 'abp/1.0', max_inflight: node.maxInflight, heartbeat_interval_ms: this.config.heartbeatMs,
          }, frame.trace_id)))
          return
        }
        if (!hello)
          throw new ChannelError('hello-required')
        if (frame.type === 'heartbeat') {
          socket.send(JSON.stringify(this.envelope('ack', node.id, {
            ack_message_id: textOf(frame.message_id),
          }, frame.trace_id)))
          return
        }
        if (frame.type === 'ack') {
          const pending = runtime.pending.get(frame.trace_id)
          if (pending) {
            clearTimeout(pending.timer)
            runtime.pending.delete(frame.trace_id)
            if (payload.accepted === true && textOf(payload.receipt) !== '')
              pending.resolve(textOf(payload.receipt))
            else
              pending.reject(new ChannelError('adapter-delivery-rejected'))
          }
          return
        }
        if (frame.type === 'event.message') {
          const session = objectOf(frame.session)
          const message = objectOf(payload.message)
          const sender = objectOf(payload.sender)
          if (session.platform !== node.platform
            || session.platform_instance_id !== node.id
            || textOf(session.user_id) !== textOf(sender.user_id))
            throw new ChannelError('abp-identity-mismatch')
          const scene = z.enum(['private', 'group', 'channel', 'guild-dm']).parse(session.conversation_mode)
          const incoming = channelIncomingSchema.parse({
            messageId: textOf(frame.message_id),
            conversation: textOf(session.session_id),
            sender: textOf(sender.user_id),
            text: textOf(message.text),
            scene,
            target: textOf(session.group_id)
                            || textOf(session.channel_id)
                            || textOf(session.user_id),
            contextToken: textOf(optionalObject(payload.platform_context).context_token),
          })
          const expectedId = deliveryId(node.id, incoming)
          if ([...runtime.traces.entries()].some(([id, trace]) => id !== expectedId && trace === frame.trace_id))
            throw new ChannelError('duplicate-abp-trace')
          runtime.traces.set(expectedId, frame.trace_id)
          const id = await this.receive(node.id, incoming)
          socket.send(JSON.stringify(this.envelope('ack', node.id, {
            ack_message_id: textOf(frame.message_id), accepted: true, delivery_id: id,
          }, frame.trace_id)))
          return
        }
        throw new ChannelError('unsupported-abp-type')
      }
      void work().catch((_error: unknown) => { socket.close(1008, 'invalid-frame') })
    })
    socket.once('close', () => {
      clearInterval(timer)
      clearTimeout(timeout)
      if (runtime.socket === socket) {
        runtime.socket = undefined
        this.setRuntimeStatus(node.id, 'connecting')
      }
      for (const pending of runtime.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new ChannelError('adapter-disconnected'))
      }
      runtime.pending.clear()
    })
    socket.on('error', () => { socket.terminate() })
  }
  private sendAbp(id: ChannelNodeId,
    deliveryId: ChannelDeliveryId,
    incoming: ChannelIncoming,
    response: string,
    signal: AbortSignal): Promise<string> {
    const runtime = this.runtimes.get(id)
    const socket = runtime?.socket
    if (!runtime || !socket || socket.readyState !== WebSocket.OPEN || !runtime.status.connected)
      return Promise.reject(new ChannelError('adapter-disconnected'))
    signal.throwIfAborted()
    const trace = runtime.traces.get(deliveryId) ?? deliveryId
    return new Promise<string>((resolve, reject) => {
      const finish = (receipt: string | Error) => {
        const pending = runtime.pending.get(trace)
        if (!pending)
          return
        clearTimeout(pending.timer)
        runtime.pending.delete(trace)
        signal.removeEventListener('abort', cancel)
        if (receipt instanceof Error)
          reject(receipt)
        else
          resolve(JSON.stringify({
            transport: 'abp/1.0', receipt,
          }))
      }
      const cancel = () =>{  finish(new ChannelError('delivery-cancelled')) }
      runtime.pending.set(trace, {
        resolve: (receipt) => { signal.removeEventListener('abort', cancel); resolve(JSON.stringify({
          transport: 'abp/1.0', receipt,
        })) }, reject: (error) => { signal.removeEventListener('abort', cancel); reject(error) }, timer: setTimeout(() =>{  finish(new ChannelError('delivery-outcome-unknown')) }, this.config.requestTimeoutMs),
      })
      signal.addEventListener('abort', cancel, {
        once: true,
      })
      const frame = {
        ...this.envelope('result.final', id, {
          success: true, reply_parts: [{
            type: 'text', text: response,
          }], delivery_mode: 'reply', final: true,
        }, trace), requires_ack: true, session: {
          session_id: incoming.conversation,
          platform: this.node(id).platform,
          platform_instance_id: id,
          conversation_mode: incoming.scene,
          user_id: incoming.sender,
          channel_id: incoming.target,

        },
      }
      socket.send(JSON.stringify(frame), (error) => { if (error)
        finish(new ChannelError('delivery-outcome-unknown')) })
    })
  }
  private async readBody(request: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
      let part: Buffer
      if (typeof chunk === 'string')
        part = Buffer.from(chunk)
      else if (chunk instanceof Uint8Array)
        part = Buffer.from(chunk)
      else
        throw new ChannelError('unsupported-or-incomplete-message')
      size += part.length
      if (size > this.config.maxBodyBytes)
        throw new ChannelError('body-too-large')
      chunks.push(part)
    }
    return Buffer.concat(chunks)
  }
  private async callback(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      const path = url.pathname.slice((this.config.pathPrefix + '/callback/').length)
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(path))
        throw new ChannelError('node-not-found')
      const id = brandString<ChannelNodeId>(path)
      const node = this.node(id)
      const runtime = this.runtimes.get(id)
      if (node.transport !== 'native' || !node.enabled || !runtime || runtime.controller.signal.aborted)
        throw new ChannelError('node-not-running')
      const secrets = await this.secrets(id)
      if (node.platform === 'wecom_ai_bot') {
        if (!secrets.token || !secrets.aes_key || node.receiveId === '')
          throw new ChannelError('missing-credential')
        const timestamp = url.searchParams.get('timestamp') ?? ''
        const nonce = url.searchParams.get('nonce') ?? ''
        const signature = url.searchParams.get('msg_signature') ?? ''
        const body = request.method === 'GET' ? undefined : await this.readBody(request)
        const outer = body ? parsePlatformJson(body.toString('utf8')) : {}
        const encrypted = request.method === 'GET' ? (url.searchParams.get('echostr') ?? '') : textOf(outer.encrypt)
        if (!equalSecret(wecomSignature(secrets.token, timestamp, nonce, encrypted), signature))
          throw new ChannelError('invalid-signature')
        assertFresh(timestamp, this.config.replayWindowMs)
        const plain = decryptWecom(secrets.aes_key, encrypted, node.receiveId)
        this.setRuntimeStatus(id, 'ready')
        if (request.method === 'GET') {
          response.writeHead(200, {
            'content-type': 'text/plain;charset=utf-8',
          })
          response.end(plain)
          return
        }
        if (request.method !== 'POST')
          throw new ChannelError('method-not-allowed')
        const payload = parsePlatformJson(plain)
        let delivery: ChannelDelivery | undefined
        if (payload.msgtype === 'stream')
          delivery = this.state().deliveries.find(item => item.id === textOf(optionalObject(payload.stream).id) && item.nodeId === id)
        else {
          const deliveryId = await this.receive(id, normalizeIncoming(node.platform, payload))
          delivery = this.state().deliveries.find(item => item.id === deliveryId)
        }
        if (!delivery)
          throw new ChannelError('stream-not-found')
        const prompt = this.callbackPrompts.get(delivery.id)
        const finished = prompt !== undefined || ['delivering', 'delivered', 'desktop', 'failed', 'cancelled', 'unknown'].includes(delivery.status)
        const reply = {
          msgtype: 'stream', stream: {
            id: delivery.id, finish: finished, content: prompt?.text ?? delivery.response,
          },
        }
        const encryptedReply = encryptWecom(secrets.aes_key, JSON.stringify(reply), node.receiveId)
        const answer = {
          encrypt: encryptedReply, msgsignature: wecomSignature(secrets.token, timestamp, nonce, encryptedReply), timestamp, nonce,
        }
        const receipt = JSON.stringify({ transport: 'wecom-callback', streamId: delivery.id })
        if (prompt !== undefined) response.once('finish', () => { prompt.receipt(receipt) })
        else if (delivery.status === 'delivering')
          response.once('finish', () => {
            const ids = this.callbackFinals.get(delivery.id) ?? [delivery.id]
            void this.change((state) => { state.deliveries = state.deliveries.map(item => ids.includes(item.id) ? { ...item, status: 'delivered', receipt, updatedAt: Date.now() } : item) })
              .then(() => { this.callbackFinals.delete(delivery.id) })
              .catch((_error: unknown) => { this.ctx.logger.warn('atlas-channels: callback receipt persistence failed') })
          })
        response.writeHead(200, {
          'content-type': 'application/json',
        })
        response.end(JSON.stringify(answer))
        return
      }
      if (node.platform !== 'qq_official_webhook' || request.method !== 'POST')
        throw new ChannelError('method-not-allowed')
      const body = await this.readBody(request)
      const timestamp = typeof request.headers['x-signature-timestamp'] === 'string' ? request.headers['x-signature-timestamp'] : ''
      const signature = typeof request.headers['x-signature-ed25519'] === 'string' ? request.headers['x-signature-ed25519'] : ''
      verifyQq(node.publicKey, signature, timestamp, body)
      const payload = parsePlatformJson(body.toString('utf8'))
      if (payload.op === 13) {
        const challenge = objectOf(payload.d)
        const token = textOf(challenge.plain_token)
        const eventTimestamp = textOf(challenge.event_ts)
        if (token === '' || eventTimestamp === '')
          throw new ChannelError('invalid-challenge')
        this.setRuntimeStatus(id, 'ready')
        response.writeHead(200, {
          'content-type': 'application/json',
        })
        response.end(JSON.stringify({
          plain_token: token, signature: qqChallenge(secrets.secret ?? '', eventTimestamp, token),
        }))
        return
      }
      assertFresh(timestamp, this.config.replayWindowMs)
      if (payload.op === 0) {
        this.setRuntimeStatus(id, 'ready')
        const event = objectOf(payload.d)
        await this.receive(id, normalizeIncoming(node.platform, {
          ...event, ...(payload.t === 'DIRECT_MESSAGE_CREATE' ? {
            direct_message: true,
          } : {}),
        }))
      }
      response.writeHead(200, {
        'content-type': 'application/json',
      })
      response.end(JSON.stringify({
        op: 12,
      }))
    }
    catch (_error: unknown) {
      if (!response.headersSent) {
        response.writeHead(401, {
          'content-type': 'application/json',
        })
        response.end(JSON.stringify({
          error: 'callback-rejected',
        }))
      }
      else
        response.destroy()
    }
  }
}
export default AtlasChannels
