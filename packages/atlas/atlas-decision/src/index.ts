/** 共享 Jev 决策服务；只返回已审计事实，不授予权限或写入知识。 @module */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service, type Volatile } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { SessionId, type Session, type SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-settings'
import type { SessionHandle } from '@deepseek-ai/dsh-session-persistence'
import { callJev, decisionBody, DecisionFailure, emptyDecisionSettings, isLocalDecisionEndpoint, parseDecisionSettings, parseJevResponse } from './protocol.ts'
import type { DecisionLimits } from './protocol.ts'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { DecisionId, DecisionQuestions, DecisionRequest, DecisionResult, DecisionSettings,
  DecisionStatus, DecisionFailureCode, DecisionRequestedData, DecisionSettledData, DecisionAnswers, DecisionAudit, DecisionPurpose } from './types.ts'
export * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 判断配置、在途请求或最近结果变化。 @mode parallel */
    'atlas-decision/status-changed'(): void
  }
}

/** 原生 Session 必须有打开的 turn，否则服务创建独立、封闭的审计 Session。 */
export interface DecisionContext { session: Session; signal?: AbortSignal }

/** 当前用途和原生配置修订的进程级消费许可。 */
export interface DecisionUseRequest {
  purpose: DecisionPurpose
  revision: number
  signal?: AbortSignal
}
/** 未获许可不会调用消费者；进入后的结果反映操作实际完成状态。 */
export type DecisionUseResult<T> = { ok: true; value: T } | { ok: false; code: DecisionFailureCode }

/** 两个审计阶段各自持久化，并按 Session 序号和判断身份配对。 */
export type DecisionAuditFrame = { type: 'atlas-decision/requested'; data: DecisionRequestedData } |
  { type: 'atlas-decision/settled'; data: DecisionSettledData }

/** 原生设置保存非秘密连接；传输容量由部署配置控制。 */
export interface Config extends DecisionLimits {
  /** 独立端点、固定模型、凭据引用与明确用途。 */
  connection: Volatile<DecisionSettings>
}
declare module '@deepseek-ai/cordis' {
  interface Context { atlasDecision: AtlasDecision }
}
function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => { reject(new DecisionFailure('cancelled')) }
    void operation.then(resolve, reject).finally(() => { signal.removeEventListener('abort', abort) })
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}
function containsCredential(request: DecisionRequest, key: string): boolean {
  const strings = [request.id, request.policyVersion, request.state]
  for (const [name, question] of Object.entries(request.questions)) {
    strings.push(name, question.instructions)
    for (const [label, description] of Object.entries(question.criteria)) {
      strings.push(label)
      if (description !== null) strings.push(description)
    }
  }
  return strings.some(value => value.includes(key))
}
/** 服务定义与正式 Jev provider 的原生装配。 */
export class AtlasDecision extends TypertRemoteService {
  static inject = ['sessions', 'agents', 'settings', 'credentials', 'sessionPersistence']
  static Config = s.object({
    connection: s.transform(s.object({ enabled: s.boolean().default(false), endpoint: s.string().default(''),
      model: s.string().default(''), credentialRef: s.string().default(''),
      purposes: s.object({ knowledge: s.boolean().default(false), tool: s.boolean().default(false) }),
    }), parseDecisionSettings).default(emptyDecisionSettings).volatile(),
    timeoutMs: s.number().step(1).min(50).max(120000).default(5000),
    maxConcurrent: s.number().step(1).min(1).max(128).default(4),
    maxRequestBytes: s.number().step(1).min(1024).max(33554432).default(65536),
    maxResponseBytes: s.number().step(1).min(1024).max(33554432).default(262144),
    maxQuestions: s.number().step(1).min(1).max(1024).default(16),
    maxChoices: s.number().step(1).min(2).max(255).default(32),
  })
  private readonly active = new Map<DecisionId, { controller: AbortController; done: Promise<DecisionResult> }>()
  private readonly uses = new Map<symbol, { controller: AbortController; done: Promise<unknown> }>()
  private configurationTail: Promise<void> = Promise.resolve()
  private configurationSerial = 0
  private usesBlocked = false
  private closed = false
  private checkedAt: number | null = null
  private error: DecisionFailureCode | null = null
  private httpStatus: number | null = null
  private readonly namespace: string
  private connectionStamp = ''

  constructor(private readonly ownerContext: Context, private readonly config: Config) {
    super(ownerContext, 'atlasDecision')
    this.namespace = ownerContext.fiber.entry?.options.id ?? 'atlas-decision'
  }
  protected [Service.init](): void {
    this.connectionStamp = JSON.stringify(parseDecisionSettings(this.config.connection.get()))
    this.ctx.effect(() => this.ctx.settings.configure({ auto: false }, this.ownerContext.fiber), 'atlas-decision: settings presentation')
    this.ctx.on('settings/document-updated', (namespace) => {
      if (namespace !== this.namespace) return
      const stamp = JSON.stringify(this.config.connection.get())
      if (stamp === this.connectionStamp) return
      this.connectionStamp = stamp
      this.revokeUses()
    })
    this.ctx.effect(() => async () => {
      this.closed = true; this.revokeUses()
      await Promise.allSettled([...this.active.values()].map(entry => entry.done))
      await Promise.allSettled([...this.uses.values()].map(entry => entry.done))
      await this.configurationTail
    }, 'atlas-decision: request lifetime')
  }
  /**
   * 读取非秘密连接及最近运行状态，不调用远端。
   * @returns 当前配置、原生修订与失败类别。
   */
  @Remote('status')
  status(): DecisionStatus {
    const value = parseDecisionSettings(this.config.connection.get())
    const descriptor = this.ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === this.namespace)
    const error = this.usesBlocked ? 'configuration-changed' : this.error
    return { value, revision: descriptor?.revision ?? 0, writable: descriptor !== undefined,
      state: this.active.size > 0 ? 'busy' : error !== null ? 'failed' : !value.enabled ? 'disabled' :
        value.endpoint === '' || value.model === '' || (value.credentialRef === '' && !isLocalDecisionEndpoint(value.endpoint)) ? 'unconfigured' : this.checkedAt === null ? 'idle' : 'ready',
      active: [...this.active.keys()], checkedAt: this.checkedAt, error, httpStatus: this.httpStatus }
  }
  /**
   * 通过原生设置修订保存连接；不发送真实或合成状态。
   * @param request 完整连接与观察到的修订。
   * @returns 保存后的状态。
   */
  @Remote('configure')
  async configure(request: { value: DecisionSettings; revision: number }): Promise<DecisionStatus> {
    const serial = ++this.configurationSerial
    this.revokeUses()
    let value: DecisionSettings
    let revision: number
    try {
      value = parseDecisionSettings(request.value)
      revision = z.number().int().nonnegative().parse(request.revision)
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error
      const path = error.issues[0]?.path[0]
      const field = path === 'endpoint' || path === 'model' || path === 'credentialRef' ? path : 'connection'
      throw new RemoteError('atlas-decision/settings-invalid', 'Invalid decision connection settings', { field })
    }
    const pending: Promise<unknown>[] = [...[...this.active.values()].map(entry => entry.done),
      ...[...this.uses.values()].map(entry => entry.done)]
    const operation = this.configurationTail.then(async () => {
      await Promise.allSettled(pending)
      if (this.closed) throw new Error('Atlas decision service is closed')
      await this.ctx.settings.mutate(this.namespace, [{ op: 'set', path: ['connection'], value }], revision)
      this.status()
      if (this.acceptingConfiguration(serial) && JSON.stringify(this.config.connection.get()) === JSON.stringify(value)) {
        this.usesBlocked = false; this.error = null; this.httpStatus = null; this.checkedAt = null
        this.ctx.emit('atlas-decision/status-changed')
      }
      return this.status()
    })
    this.configurationTail = operation.then(() => {}, () => {})
    return operation
  }
  private acceptingConfiguration(serial: number): boolean { return !this.closed && serial === this.configurationSerial }
  private acceptingUses(): boolean { return !this.closed && !this.usesBlocked }
  private revokeUses(): void {
    this.usesBlocked = true; this.error = 'configuration-changed'; this.httpStatus = null
    this.ctx.emit('atlas-decision/status-changed')
    for (const entry of this.active.values()) entry.controller.abort()
    for (const entry of this.uses.values()) entry.controller.abort()
  }
  /**
   * 同步核对当前进程尚未撤销的用途和配置修订，供最终事务拒绝旧准入。
   * @param request 当前用途、原生修订及可选消费者取消信号。
   * @returns 当前许可是否仍有效，不读取历史批准。
   */
  canUse(request: DecisionUseRequest): boolean {
    if (!this.acceptingUses() || request.signal?.aborted === true) return false
    const status = this.status()
    return this.acceptingUses() && status.revision === request.revision && status.value.enabled && status.value.purposes[request.purpose]
  }
  /**
   * 在当前用途许可内持有完整消费者操作，连接更新或卸载撤销并等待其完成。
   * @param request 绑定的用途、配置修订与消费者生命周期。
   * @param operation 获许可后调用的实际操作；须观察信号，包含最后异步提交。
   * @returns 未接纳时的受控失败，或已接纳操作的实际结果；操作异常原样拒绝。
   */
  withUse<T>(request: DecisionUseRequest, operation: (signal: AbortSignal) => Promise<T>): Promise<DecisionUseResult<T>> {
    request = { ...request }
    const failed = (): DecisionUseResult<T> => ({ ok: false,
      code: this.closed ? 'closed' : request.signal?.aborted === true ? 'cancelled' : 'configuration-changed' })
    if (!this.canUse(request)) return Promise.resolve(failed())
    const controller = new AbortController()
    const signal = request.signal === undefined ? controller.signal : AbortSignal.any([request.signal, controller.signal])
    const token = Symbol('decision-use')
    const done: Promise<DecisionUseResult<T>> = Promise.resolve().then(async () => {
      if (signal.aborted || !this.canUse(request)) return failed()
      return { ok: true as const, value: await operation(signal) }
    }).finally(() => { this.uses.delete(token) })
    this.uses.set(token, { controller, done })
    return done
  }
  /**
   * 只发送固定合成样例，关闭连接和用途时亦可测试；不修改任何开关。
   * @param request 测试身份，供取消及审计关联。
   * @returns 测试后的非秘密状态；本次取消返回 cancelled 标记，不修改全局连接事实。
   */
  @Remote('testConnection')
  async testConnection(request: { id: DecisionId }): Promise<DecisionStatus> {
    const session = this.ctx.sessions.prepare(SessionId(`atlas-decision-${randomUUID()}`))
    const result = await this.run({ id: request.id, purpose: 'knowledge', policyVersion: 'connection-test-v1',
      state: 'Synthetic Atlas connection test. The label in this sample is blue.',
      questions: { label: { instructions: 'Which color label is explicitly stated?',
        criteria: { blue: 'The label is blue.', red: 'The label is red.', abstain: 'The sample does not specify a label.' } } },
    }, { session }, true)
    if (!result.ok && result.code !== 'cancelled') { this.error = result.code; this.httpStatus = result.httpStatus; this.checkedAt = Date.now() }
    this.ctx.emit('atlas-decision/status-changed')
    const status = this.status()
    return !result.ok && result.code === 'cancelled' ? { ...status, error: 'cancelled', httpStatus: null } : status
  }
  /**
   * 取消确切在途请求，不影响已完成判断或资源权限。
   * @param request 请求身份。
   * @returns 是否找到并取消了在途请求。
   */
  @Remote('cancel')
  cancel(request: { id: DecisionId }): boolean {
    const entry = this.active.get(request.id)
    entry?.controller.abort()
    return entry !== undefined
  }
  /**
   * 按连接用途发送独立 Choice 问题；只有输入与结果均已持久审计才返回成功。
   * @param request 消费者冻结的完整状态、问题和策略版本。
   * @param context 原生 Session 与消费者取消信号。
   * @returns 远端事实或受控失败；从不授予批准或知识生效。
   */
  evaluate<Q extends DecisionQuestions>(request: DecisionRequest<Q>, context: DecisionContext): Promise<DecisionResult<Q>> {
    return this.run(request, context, false)
  }

  /**
   * 从原生持久 Session 重建唯一成对的成功事实，不信任进程缓存或消费者传入概率。
   * @param request 审计 Session 与确切判断身份。
   * @returns 已持久的请求及成功结果；不成对、重复身份、失败或不可读时为空。
   */
  async readAudit(request: { sessionId: SessionId; id: DecisionId }): Promise<DecisionAudit | null> {
    try {
      const live = this.ctx.sessions.get(request.sessionId)
      if (live !== undefined && !await this.ctx.sessions.flush(live)) return null
      const handle = await this.ctx.sessionPersistence.open(request.sessionId, 'read')
      try {
        const { events } = await handle.read()
        const matching = events.flatMap((event) => {
          const frame = this.auditFrameOf(event)
          return frame?.data.id === request.id ? [{ ...frame, seq: event.seq }] : []
        })
        const requested = matching.filter(event => event.type === 'atlas-decision/requested')
        const settled = matching.filter(event => event.type === 'atlas-decision/settled')
        const start = requested[0]; const end = settled[0]
        if (requested.length !== 1 || settled.length !== 1 || start?.type !== 'atlas-decision/requested' ||
          end?.type !== 'atlas-decision/settled' || start.seq >= end.seq || !end.data.outcome.ok) return null
        let open: number | null = null
        let sourceTurn: number | null = null
        for (const event of events) {
          if (event.type === 'turn/start') open = event.data.turn
          if (event.seq === start.seq) sourceTurn = open
          if (event.seq === end.seq && (sourceTurn === null || open !== sourceTurn)) return null
          if (event.type === 'turn/end') open = null
        }
        decisionBody(start.data.connection.model, start.data.state, start.data.questions, this.config)
        const result = parseJevResponse({ model: end.data.outcome.model, answers: end.data.outcome.answers,
          usage: { input_tokens: end.data.outcome.usage.inputTokens, output_tokens: end.data.outcome.usage.outputTokens } },
        start.data.connection.model, start.data.questions)
        return { sessionId: request.sessionId, requestSeq: start.seq, settledSeq: end.seq,
          request: start.data, result: { ok: true, ...result } }
      } finally { await handle.close() }
    } catch (_error) {
      this.error = 'audit-unavailable'; this.httpStatus = null
      return null
    }
  }

  private run<Q extends DecisionQuestions>(request: DecisionRequest<Q>, context: DecisionContext,
    probe: boolean): Promise<DecisionResult<Q>> {
    const failed = (code: DecisionFailureCode): DecisionResult<Q> =>
      ({ ok: false, id: request.id, sessionId: null, code, httpStatus: null })
    if (this.closed) return Promise.resolve(failed('closed'))
    if (!probe && this.usesBlocked) return Promise.resolve(failed('configuration-changed'))
    const value = parseDecisionSettings(this.config.connection.get())
    if (!probe && !value.enabled) return Promise.resolve(failed('disabled'))
    if (!probe && !value.purposes[request.purpose]) return Promise.resolve(failed('purpose-disabled'))
    if (value.endpoint === '' || value.model === '' || (value.credentialRef === '' && !isLocalDecisionEndpoint(value.endpoint)))
      return Promise.resolve(failed('unconfigured'))
    if (this.active.size >= this.config.maxConcurrent || this.active.has(request.id)) return Promise.resolve(failed('busy'))
    let frozen: DecisionRequest<Q>
    let body: string
    try {
      z.string().min(1).max(200).parse(request.id)
      z.string().min(1).max(200).parse(request.policyVersion)
      frozen = structuredClone(request)
      body = decisionBody(value.model, frozen.state, frozen.questions, this.config)
    } catch (error: unknown) { return Promise.resolve(failed(error instanceof DecisionFailure ? error.code : 'invalid-request')) }
    const stamp = JSON.stringify(value)
    const controller = new AbortController()
    const abort = (): void => { controller.abort() }
    context.signal?.addEventListener('abort', abort, { once: true })
    if (context.signal?.aborted === true) controller.abort()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, this.config.timeoutMs)
    const done = Promise.resolve().then(() => this.execute(frozen, context.session, value, stamp, body, controller.signal, probe,
      () => timedOut)).finally(() => {
      clearTimeout(timer); context.signal?.removeEventListener('abort', abort); this.active.delete(request.id)
      this.ctx.emit('atlas-decision/status-changed')
    })
    this.active.set(request.id, { controller, done })
    this.ctx.emit('atlas-decision/status-changed')
    return done
  }

  /** 写入当前交付形态的审计表示。 @param session 原生会话。 @param frame 已校验的阶段记录。 @returns 原生日志中的确切序号。 */
  protected appendAuditFrame(session: Session, frame: DecisionAuditFrame): SessionSeq {
    return session.append(frame.type, frame.data).seq
  }

  /** 读取当前交付形态支持的审计表示。 @param event 已读取的原生日志事件。 @returns 识别出的审计阶段。 */
  protected auditFrameOf(event: SessionEvent): DecisionAuditFrame | undefined {
    if (event.type === 'atlas-decision/requested' || event.type === 'atlas-decision/settled') return event
  }

  /** 刷新原生持久化并取回确切记录。 @param session 会话。 @param seq 待验证的序号。 @param signal 阶段取消信号。 @returns 已落盘记录。 */
  protected async readAuditCheckpoint(session: Session, seq: SessionSeq, signal: AbortSignal): Promise<SessionEvent | undefined> {
    if (!await abortable(this.ctx.sessions.flush(session), signal)) throw new DecisionFailure('audit-unavailable')
    const handle = await this.ctx.sessionPersistence.open(session.id, 'read', { signal })
    try {
      const { events } = await handle.read(seq, 1, { signal })
      return events[0]
    } finally { await handle.close() }
  }

  private async checkpoint(session: Session, event: DecisionAuditFrame & { seq: SessionSeq }, signal: AbortSignal): Promise<void> {
    const saved = await this.readAuditCheckpoint(session, event.seq, signal)
    const frame = saved === undefined ? undefined : this.auditFrameOf(saved)
    if (saved?.seq !== event.seq || frame?.type !== event.type || !isDeepStrictEqual(frame.data, event.data))
      throw new DecisionFailure('audit-unavailable')
  }

  private async execute<Q extends DecisionQuestions>(request: DecisionRequest<Q>, caller: Session, value: DecisionSettings, stamp: string,
    body: string, signal: AbortSignal, probe: boolean, timedOut: () => boolean): Promise<DecisionResult<Q>> {
    let session: Session | undefined
    let own = false
    let requestSeq: SessionSeq | undefined
    let sourceTurn: SessionSeq | null = null
    let writer: SessionHandle | undefined
    let release: (() => void) | undefined
    let result: DecisionResult<Q>
    let closedCleanly = true
    try {
      result = await (async (): Promise<DecisionResult<Q>> => {
        let outcome: DecisionSettledData['outcome']
        try {
          signal.throwIfAborted()
          const secret = value.credentialRef === '' ? undefined
            : await abortable(this.ctx.credentials.resolve(credentialRef(value.credentialRef)), signal)
          if (value.credentialRef !== '' && secret === undefined) throw new DecisionFailure('missing-credential')
          if (secret !== undefined && !/^[\x21-\x7E]+$/u.test(secret.value)) throw new DecisionFailure('invalid-credential')
          if (secret !== undefined && containsCredential(request, secret.value)) throw new DecisionFailure('invalid-request')
          const boundary = this.ctx.agents.turnBoundaryOf(caller)
          sourceTurn = boundary.openTurnStartSeq
          own = probe || sourceTurn === null
          session = probe ? caller : own ? this.ctx.sessions.prepare(SessionId(`atlas-decision-${randomUUID()}`)) : caller
          if (own) {
            writer = await this.ctx.sessionPersistence.create(session.header, { signal })
            release = this.ctx.sessions.enter(session)
            this.ctx.sessions.announce(session)
          }
          if (own) session.append('turn/start', { turn: 1 })
          try {
            const metadata = this.status()
            const requested: DecisionAuditFrame = { type: 'atlas-decision/requested', data: { ...request,
              purpose: probe ? 'connection-test' : request.purpose,
              connection: { endpoint: value.endpoint, model: value.model, revision: metadata.revision } } }
            requestSeq = this.appendAuditFrame(session, requested)
            await this.checkpoint(session, { ...requested, seq: requestSeq }, signal)
          } catch (_error) {
            if (signal.aborted) throw new DecisionFailure('cancelled')
            throw new DecisionFailure('audit-unavailable')
          }
          if (JSON.stringify(this.config.connection.get()) !== stamp) throw new DecisionFailure('configuration-changed')
          const response = await callJev(value, body, request.questions, secret?.value, this.config.maxResponseBytes, signal)
          signal.throwIfAborted()
          if (JSON.stringify(this.config.connection.get()) !== stamp) throw new DecisionFailure('configuration-changed')
          outcome = { ok: true, ...response }
        } catch (error: unknown) {
          const failure = timedOut() ? new DecisionFailure('timeout') : signal.aborted ? new DecisionFailure('cancelled') :
            error instanceof DecisionFailure ? error : new DecisionFailure('network')
          outcome = { ok: false, code: failure.code, httpStatus: failure.httpStatus }
        }
        if (session !== undefined) {
          if (!own && this.ctx.agents.turnBoundaryOf(session).openTurnStartSeq !== sourceTurn) {
            this.error = 'audit-unavailable'; this.httpStatus = null
            return { ok: false, id: request.id, sessionId: session.id, code: 'audit-unavailable', httpStatus: null }
          }
          try {
            const settled: DecisionAuditFrame = { type: 'atlas-decision/settled', data: { id: request.id, outcome } }
            const settledSeq = this.appendAuditFrame(session, settled)
            if (own) session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
            await this.checkpoint(session, { ...settled, seq: settledSeq }, AbortSignal.timeout(this.config.timeoutMs))
            if (outcome.ok && signal.aborted) {
              outcome = { ok: false, code: timedOut() ? 'timeout' : 'cancelled', httpStatus: null }
            }
            if (outcome.ok && requestSeq !== undefined) {
              this.checkedAt = Date.now(); this.error = null; this.httpStatus = null
              return { ok: true, id: request.id, sessionId: session.id, requestSeq, settledSeq,
                model: outcome.model, answers: outcome.answers as DecisionAnswers<Q>, usage: outcome.usage }
            }
          } catch (_error) { outcome = { ok: false, code: 'audit-unavailable', httpStatus: null } }
        }
        const code = outcome.ok ? 'audit-unavailable' : outcome.code
        const httpStatus = outcome.ok ? null : outcome.httpStatus
        if (code !== 'cancelled') { this.error = code; this.httpStatus = httpStatus; this.checkedAt = Date.now() }
        return { ok: false, id: request.id, sessionId: session?.id ?? null, code, httpStatus }
      })()
    } finally {
      try { await writer?.close() }
      catch (_error) { closedCleanly = false }
      release?.()
    }
    if (!closedCleanly) {
      this.error = 'audit-unavailable'; this.httpStatus = null
      return { ok: false, id: request.id, sessionId: session?.id ?? null, code: 'audit-unavailable', httpStatus: null }
    }
    return result
  }
}
export default AtlasDecision
