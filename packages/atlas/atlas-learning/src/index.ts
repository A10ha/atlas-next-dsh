/** 获准新增来源的后台提炼；知识提交与审核由同一记忆服务持有。 @module */
import { createHash, randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session, type SessionHeader } from '@deepseek-ai/dsh-session'
import { NativeToolExecutor } from '@deepseek-ai/dsh-tool-executor-native'
import { decisionId, type DecisionId } from '@deepseek-ai/dsh-atlas-decision/types'
import type {} from '@deepseek-ai/dsh-atlas-decision'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-workbench'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type { AtlasLearningBatchId, AtlasMemoryDecisionId, AtlasMemoryMaterialId, MemoryFreezeRequest,
  MemoryFrozenBatch, MemoryGovernance, MemoryLearningBatch, MemoryMaterialSnapshot, MemoryProposal } from '@deepseek-ai/dsh-atlas-memory/types'
import { admissionFromAudit } from './admission.ts'
import { LEARNING_INSTRUCTIONS, parseProposals } from './proposals.ts'
import { KNOWLEDGE_POLICY_VERSION, KNOWLEDGE_QUESTIONS } from './questions.ts'
import type { AnswerFeedbackRequest, MemoryResult } from '@deepseek-ai/dsh-atlas-memory/types'
import type { LearningFailure, LearningStatus } from './types.ts'

export type * from './types.ts'

function isLearningAuditSession(header: SessionHeader): boolean {
  return header.origin === 'subagent' && header.cwd === undefined && (header.delegationDepth ?? 0) === 0
}

declare module '@deepseek-ai/cordis' {
  interface Context { atlasLearning: AtlasLearning }
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** 已获准冻结来源，不能作为用户教学或新的独立证据。 */
    'atlas-memory-learning': { kind: 'atlas-memory-learning'; batchId: AtlasLearningBatchId }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 已持有的运行状态变化，不触发外部调用。 @mode parallel */
    'atlas-learning/status-changed'(): void
  }
}

/** 运行限制可从部署配置校验，不在普通学习界面增加必填表单。 */
export interface Config {
  /** 新增来源合并等待，单位毫秒。 */
  delayMs: number
  /** 当前进程待提炼批次数上限，超过后显示积压。 */
  maxQueuedBatches: number
  /** 单次提炼输入完整序列化字符上限，超出不发送或截断。 */
  maxInputChars: number
  /** 单次提炼输出字符上限。 */
  maxOutputChars: number
  /** 单批次生成提案上限。 */
  maxProposals: number
  /** 提炼任务取消期限，单位毫秒。 */
  timeoutMs: number
  /** 已校准策略的最低选项概率；缺省只整理待审，不自动生效。 */
  minimumProbability?: number
}

/** 学习服务只安排获准工作，不在恢复或配置读取时重发旧请求。 */
export class AtlasLearning extends TypertRemoteService {
  static inject = ['atlasMemory', 'atlasDecision', 'atlasWorkbench', 'agents', 'sessions', 'sessionPersistence', 'agentDefaultModel']
  static Config = s.object({ delayMs: s.number().step(1).min(0).max(60000).default(2000),
    maxQueuedBatches: s.number().step(1).min(1).max(1000).default(64),
    maxInputChars: s.number().step(1).min(1000).max(1000000).default(48000),
    maxOutputChars: s.number().step(1).min(1000).max(100000).default(24000),
    maxProposals: s.number().step(1).min(1).max(32).default(8),
    timeoutMs: s.number().step(1).min(100).max(600000).default(120000),
    minimumProbability: s.number().min(Number.MIN_VALUE).max(1),
  })
  private readonly queued = new Map<AtlasLearningBatchId, MemoryFreezeRequest>()
  private readonly intake = new Set<Promise<void>>()
  private readonly conversationIntake = new Map<SessionId, Promise<void>>()
  private readonly auditLocations = new Map<AtlasMemoryDecisionId, {
    sessionId: SessionId
    id: DecisionId
    batchId: AtlasLearningBatchId
    connectionRevision: number
  }>()
  private readonly lifetime = new AbortController()
  private readonly watchers = new Set<() => void>()
  private revision = 0
  private intakeGeneration = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: { batch: MemoryLearningBatch
    controller: AbortController
    task: Promise<void>
    sessionId: SessionId | null
    phase: 'preparing' | 'extracting' | 'reviewing' } | null = null
  private accepting = true
  private halted = false
  private policyRevision = 0
  private exclusionRevision = 0
  private error: LearningFailure | null = null

  constructor(ctx: Context, private readonly config: Config) { super(ctx, 'atlasLearning') }

  protected [Service.init](): void {
    const ctx = this.ctx
    const governance = this.governance()
    this.policyRevision = governance.policyRevision
    this.exclusionRevision = governance.exclusionRevision
    const materialOf = (id: AtlasMemoryMaterialId): MemoryMaterialSnapshot | null => {
      const note = ctx.atlasWorkbench.catalog().notes.find(value => value.id === String(id))
      if (note === undefined) return null
      const policy = this.governance()
      return { id, version: String(note.version), title: note.title, text: note.text, scope: { kind: 'personal' }, updatedAt: note.updatedAt,
        allowed: policy.learning.materials && policy.materialsSince !== null && note.updatedAt > policy.materialsSince }
    }
    const material = ctx.atlasMemory.registerMaterialResolver({ read: id => Promise.resolve(materialOf(id)), current: (ref) => {
      const value = materialOf(ref.materialId)
      return value?.allowed === true && value.version === ref.version
    } })
    const verifier = ctx.atlasMemory.registerAdmissionVerifier({ read: async (id) => {
      const location = this.auditLocations.get(id)
      if (location === undefined || !ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: location.connectionRevision })) return null
      const audit = await ctx.atlasDecision.readAudit(location)
      return audit === null ? null : admissionFromAudit(audit, this.config.minimumProbability, location.connectionRevision)
    }, isCurrent: (decision) => {
      const location = this.auditLocations.get(decision.id)
      return this.enabled(this.governance()) && this.running !== null && !this.running.controller.signal.aborted &&
        location !== undefined && this.running.batch.id === location.batchId &&
        ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: location.connectionRevision }) &&
        ctx.atlasDecision.status().value.model === decision.model && this.config.minimumProbability === decision.minimumProbability
    } })
    ctx.on('atlas-memory/changed', () => { this.policyChanged() })
    ctx.on('atlas-workbench/note-changed', (id) => {
      if (id === null) { this.running?.controller.abort(); return }
      if (this.running?.batch.sources.some(source => source.kind === 'material' && String(source.materialId) === String(id))) this.running.controller.abort()
      const policy = this.governance()
      if (!this.enabled(policy) || !policy.learning.materials) return
      const note = ctx.atlasWorkbench.catalog().notes.find(value => value.id === id)
      if (note === undefined) return
      const request = { materials: [{ id: brandString<AtlasMemoryMaterialId>(id), ifVersion: String(note.version) }] }
      const generation = this.intakeGeneration
      void this.track((async () => {
        for (const [batchId, waiting] of this.queued) if (waiting.materials?.some(source => source.id === String(id))) {
          this.queued.delete(batchId)
          await ctx.atlasMemory.setBatchState({ id: batchId, status: 'cancelled', error: 'source-updated' })
        }
        await this.freeze({ ...request, id: this.batchId(policy.policyRevision, request),
          ifPolicyRevision: policy.policyRevision }, false, generation)
      })())
    })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'turn/end' || isLearningAuditSession(session.header) || !this.enabled(this.governance())) return
      this.queueConversation(session.id, event.seq + 1, false)
    })
    ctx.on('agent/created', ({ agent }) => {
      if (!isLearningAuditSession(agent.session.header) && this.enabled(this.governance())) {
        this.queueConversation(agent.session.id, agent.session.seq, true)
      }
    })
    ctx.effect(() => async () => {
      this.accepting = false
      this.intakeGeneration++
      this.lifetime.abort()
      if (this.timer !== undefined) clearTimeout(this.timer)
      this.queued.clear(); this.running?.controller.abort()
      await Promise.allSettled([...this.intake])
      try { await this.running?.task }
      finally { material(); verifier(); this.auditLocations.clear() }
    }, 'atlas-learning: drain background work')
  }

  /** 一键标记一个回答，按学习配置安排后台任务。
   * @param request 回答标识、所见版本与操作。
   * @returns 标记落盘或并发冲突。
   */
  @Remote('markAnswer')
  markAnswer(request: AnswerFeedbackRequest): Promise<MemoryResult<boolean>> {
    const route = this.ctx.atlasMemory.learningPolicy().model
    const selected = route.kind === 'specific' ? route : this.ctx.agentDefaultModel.currentSelection()
    return this.ctx.atlasMemory.markAnswer(request, selected)
  }

  /** 查询只反映实际运行和配置，不会启动后台发送。
   * @returns 任务状态及自动准入可用性。
   */
  @Remote('status')
  status(): LearningStatus {
    const policy = { learning: this.ctx.atlasMemory.learningPolicy() }
    const decision = this.ctx.atlasDecision.status()
    const automatic = policy.learning.mode === 'automatic' && this.enabled(policy)
    return { state: policy.learning.mode === 'manual' ? 'manual' : policy.learning.paused ? 'paused' :
      this.running !== null ? 'running' : this.error === 'unconfigured-model' ? 'unconfigured' : this.error !== null ? 'failed' : 'idle',
    active: this.running === null ? null : { batchId: this.running.batch.id, sessionId: this.running.sessionId, phase: this.running.phase },
    queued: this.queued.size, automaticAdmission: !this.ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: decision.revision }) ? 'unconfigured' :
      automatic && this.config.minimumProbability !== undefined ? 'ready' : 'review-only', error: this.error }
  }

  /** 只读取运行事实与已保存模式，不扫描完整知识目录。
   * @returns 学习状态和当前模式。
   */
  activitySummary(): LearningStatus & { mode: 'manual' | 'review' | 'automatic' } {
    return { ...this.status(), mode: this.ctx.atlasMemory.learningPolicy().mode }
  }

  /** 仅传输进程状态失效通知，初始通知触发一次权威读取。
   * @param signal 当前客户端订阅生命周期。
   * @returns 合并连续变化的通知序号。
   */
  @Remote({ mode: 'stream' })
  async *watchStatus(signal: AbortSignal): AsyncIterable<number> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    let pending = true; let wake: (() => void) | undefined
    const changed = (): void => { pending = true; wake?.() }
    this.watchers.add(changed)
    const abort = (): void => { wake?.() }
    lifetime.addEventListener('abort', abort, { once: true })
    try {
      while (!lifetime.aborted) {
        if (pending) { pending = false; yield this.revision; continue }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    } finally { this.watchers.delete(changed); lifetime.removeEventListener('abort', abort) }
  }

  /** 用户明确重试一批；旧代次、失效来源和已完成结果不会重新发送。
   * @param request 已保存批次身份。
   * @returns 是否安排了可核验的当前任务。
   */
  @Remote('retry')
  async retry(request: { id: AtlasLearningBatchId }): Promise<boolean> {
    const policy = this.governance()
    const batch = policy.batches.find(value => value.id === request.id)
    if (!this.enabled(policy) || batch === undefined || batch.policyRevision !== policy.policyRevision ||
      batch.exclusionRevision !== policy.exclusionRevision ||
      batch.status === 'completed' || batch.status === 'review' || this.running?.batch.id === batch.id) return false
    const input = this.requestOf(batch)
    await this.freeze(input, false)
    return this.queued.has(batch.id) || this.running?.batch.id === batch.id
  }

  /** 取消等待和当前发送，保留知识、来源和学习许可；既有失败继续可见。
   * @returns 当前运行快照；取消本身不构成失败，也不会表示知识已提交。
   */
  @Remote('cancel')
  async cancel(): Promise<LearningStatus> {
    this.intakeGeneration++
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
    const waiting = [...this.queued.keys()]; this.queued.clear()
    const active = this.running
    active?.controller.abort()
    this.publish()
    for (const id of waiting) await this.ctx.atlasMemory.setBatchState({ id, status: 'paused' })
    await active?.task
    return this.status()
  }

  private governance(): MemoryGovernance { return this.ctx.atlasMemory.catalog().governance }
  private enabled(value: Pick<MemoryGovernance, 'learning'>): boolean {
    return this.accepting && !this.halted && value.learning.mode !== 'manual' && !value.learning.paused
  }
  private batchId(revision: number, address: object): AtlasLearningBatchId {
    return brandString<AtlasLearningBatchId>(createHash('sha256').update(JSON.stringify([revision, address])).digest('hex'))
  }
  private track(task: Promise<void>): Promise<void> {
    const handled = task.catch((error: unknown) => {
      this.halted = true; this.error = 'audit-unavailable'; this.queued.clear(); this.running?.controller.abort()
      this.ctx.logger.warn('Atlas learning intake stopped; restart is required to verify durable state', error)
      this.publish()
    })
    this.intake.add(handled)
    void handled.finally(() => { this.intake.delete(handled) })
    return handled
  }
  private queueConversation(sessionId: SessionId, beforeSeq: number, recovering: boolean): void {
    const generation = this.intakeGeneration
    const task = (this.conversationIntake.get(sessionId) ?? Promise.resolve())
      .then(() => this.captureConversation(sessionId, beforeSeq, recovering, generation))
    const settled = this.track(task)
    this.conversationIntake.set(sessionId, settled)
    void settled.finally(() => { if (this.conversationIntake.get(sessionId) === settled) this.conversationIntake.delete(sessionId) })
  }
  private async captureConversation(sessionId: SessionId, beforeSeq: number, recovering: boolean, generation: number): Promise<void> {
    const policy = this.governance()
    if (!this.enabled(policy) || !policy.learning.conversations || policy.temporarySessions.includes(sessionId)) return
    while (this.accepting) {
      const previous = this.governance().conversationCursors?.find(value => value.sessionId === sessionId)?.lastCapturedSeq ?? -1
      const messageIds = await this.ctx.atlasMemory.pendingConversationSources(sessionId, beforeSeq)
      if (messageIds.length === 0) return
      const address = { conversation: { sessionId, messageIds } }
      await this.freeze({ ...address, id: this.batchId(policy.policyRevision, address),
        ifPolicyRevision: policy.policyRevision }, recovering, generation)
      const captured = this.governance().conversationCursors?.find(value => value.sessionId === sessionId)?.lastCapturedSeq ?? -1
      if (captured <= previous) return
    }
  }
  private requestOf(batch: MemoryLearningBatch): MemoryFreezeRequest {
    const conversation = batch.sources.find(source => source.kind === 'conversation')
    const messageIds = batch.sources.flatMap(source => source.kind === 'conversation' ? [source.messageId] : [])
    const materials = batch.sources.flatMap(source => source.kind === 'material' ? [{ id: source.materialId, ifVersion: source.version }] : [])
    return { id: batch.id, ifPolicyRevision: batch.policyRevision,
      ...(conversation?.kind === 'conversation' ? { conversation: { sessionId: conversation.sessionId, messageIds } } : {}),
      ...(materials.length > 0 ? { materials } : {}) }
  }
  private async freeze(request: MemoryFreezeRequest, recovering: boolean, generation: number = this.intakeGeneration): Promise<void> {
    if (!this.accepting) return
    const result = await this.ctx.atlasMemory.freezeBatch(request)
    if (!result.ok) {
      if (this.governance().batches.some(batch => batch.id === request.id)) {
        await this.ctx.atlasMemory.setBatchState({ id: request.id, status: 'cancelled', error: result.code })
      }
      return
    }
    const batch = result.value.batch
    if (batch.status === 'completed' || batch.status === 'review' || this.running?.batch.id === batch.id) return
    if (recovering || generation !== this.intakeGeneration || !this.enabled(this.governance())) {
      await this.ctx.atlasMemory.setBatchState({ id: batch.id, status: 'paused' }); return
    }
    if (this.queued.size >= this.config.maxQueuedBatches) {
      this.error = 'queue-full'
      this.publish()
      await this.ctx.atlasMemory.setBatchState({ id: batch.id, status: 'paused', error: 'queue-full' }); return
    }
    this.queued.set(batch.id, request)
    this.publish()
    this.schedule()
  }
  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer)
    if (!this.accepting || this.running !== null || this.queued.size === 0) return
    this.timer = setTimeout(() => { this.timer = undefined; this.startNext() }, this.config.delayMs)
  }
  private startNext(): void {
    if (!this.enabled(this.governance()) || this.running !== null) return
    const request = this.queued.values().next().value
    if (request === undefined) return
    this.queued.delete(request.id)
    const batch = this.governance().batches.find(value => value.id === request.id)
    if (batch === undefined) { this.schedule(); return }
    const controller = new AbortController()
    const task = Promise.resolve().then(() => this.run(request, controller)).catch((error: unknown) => {
      this.halted = true; this.error = 'audit-unavailable'; this.queued.clear()
      this.ctx.logger.warn('Atlas learning stopped; restart is required to verify durable state', error)
      this.publish()
    })
    this.running = { batch, controller, task, sessionId: null, phase: 'preparing' }
    this.publish()
    void task.finally(() => { this.running = null; this.publish(); this.schedule() })
  }
  private policyChanged(): void {
    const current = this.governance()
    if (current.policyRevision === this.policyRevision && current.exclusionRevision === this.exclusionRevision) return
    this.policyRevision = current.policyRevision; this.exclusionRevision = current.exclusionRevision
    this.intakeGeneration++
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
    this.queued.clear(); this.running?.controller.abort()
    this.publish()
  }
  private async run(request: MemoryFreezeRequest, controller: AbortController): Promise<void> {
    const current = await this.ctx.atlasMemory.freezeBatch(request)
    if (!current.ok) {
      if (this.governance().policyRevision === request.ifPolicyRevision) await this.failed(request.id, 'source-unavailable')
      return
    }
    if (controller.signal.aborted) {
      await this.ctx.atlasMemory.setBatchState({ id: request.id, status: 'paused' }); return
    }
    const frozen = current.value
    const route = this.governance().learning.model
    const selection = route.kind === 'specific' ? route : this.ctx.agentDefaultModel.currentSelection()
    if (!selection.provider || !selection.model) { await this.failed(request.id, 'unconfigured-model'); return }
    const input = LEARNING_INSTRUCTIONS + '\nAuthorized frozen input:\n' + JSON.stringify(frozen)
    if (input.length > this.config.maxInputChars) { await this.failed(request.id, 'input-too-large'); return }
    const sessionId = SessionId(randomUUID())
    const running = await this.ctx.atlasMemory.setBatchState({ id: request.id, status: 'running', sessionId })
    if (!running.ok) return
    if (this.running !== null) { this.running.sessionId = sessionId; this.running.phase = 'extracting'; this.publish() }
    let handle: AgentHandle | undefined
    const observed = { output: '', completed: false, finished: false, failure: 'cancelled' as LearningFailure }
    const stop = this.ctx.on('session/event', (session, event) => {
      if (session.id !== sessionId) return
      if (event.type === 'turn/end') observed.completed = event.data.reason.kind === 'completed'
      if (event.type === 'assistant/message') {
        observed.output = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
        if (observed.output.length > this.config.maxOutputChars) { observed.failure = 'invalid-output'; controller.abort() }
      }
    })
    const timer = setTimeout(() => { observed.failure = 'timeout'; controller.abort(new Error('Atlas learning deadline')) }, this.config.timeoutMs)
    const cancel = (): void => { handle?.agent.cancel({ kind: 'user' }) }
    const cancelled = (): boolean => controller.signal.aborted
    controller.signal.addEventListener('abort', cancel, { once: true })
    try {
      handle = await this.ctx.agents.create({ sessionId, meta: { origin: 'subagent' }, signal: controller.signal,
        agentOptions: { provider: selection.provider, model: selection.model }, setup: (agentCtx) => {
          agentCtx.tools.setExecutor(new NativeToolExecutor(agentCtx)); agentCtx.tools.restrict({ allow: [] })
        } })
      controller.signal.throwIfAborted()
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: input }], source: { kind: 'atlas-memory-learning', batchId: request.id } }))
      await handle.agent.whenIdle()
      observed.finished = true
      controller.signal.throwIfAborted()
      if (!observed.completed) { await this.failed(request.id, 'model-failed'); return }
      if (!await this.ctx.sessions.flush(handle.agent.session)) { await this.failed(request.id, 'audit-unavailable'); return }
      let proposals
      try { proposals = parseProposals(observed.output, request.id, frozen.batch.scope, this.config.maxProposals) }
      catch (_error) { await this.failed(request.id, 'invalid-output'); return }
      const submitted = await this.ctx.atlasMemory.submitProposals({ batchId: request.id, proposals })
      if (!submitted.ok) { await this.failed(request.id, submitted.code === 'invalid' ? 'invalid-output' : 'stale'); return }
      this.error = null
      if (this.running !== null) { this.running.phase = 'reviewing'; this.publish() }
      for (const value of submitted.value) {
        controller.signal.throwIfAborted()
        if (this.halted) break
        if (value.status === 'pending') await this.review(frozen, value, handle.agent.session, controller.signal)
      }
    } catch (error) {
      if (observed.finished && !cancelled()) throw error
      await this.failed(request.id, cancelled() ? observed.failure : 'model-failed')
      if (!cancelled()) this.ctx.logger.warn('Atlas background extraction failed', error)
    } finally {
      clearTimeout(timer); controller.signal.removeEventListener('abort', cancel); stop()
      await handle?.dispose()
    }
  }
  private async review(frozen: MemoryFrozenBatch, proposal: MemoryProposal, session: Session, signal: AbortSignal): Promise<void> {
    const minimumProbability = this.config.minimumProbability
    if (minimumProbability === undefined || proposal.kind !== 'fact' || proposal.change === 'revise' || proposal.claim !== undefined ||
      (proposal.entitySuggestions?.length ?? 0) > 0 || this.ctx.atlasMemory.learningPolicy().mode !== 'automatic') return
    const policy = this.governance()
    if (!this.enabled(policy) || !policy.proposals.some(value => value.id === proposal.id && value.status === 'pending')) return
    const decision = this.ctx.atlasDecision.status()
    if (!decision.value.enabled || !decision.value.purposes.knowledge) return
    const result = await this.ctx.atlasDecision.evaluate({ id: decisionId(randomUUID()), purpose: 'knowledge', policyVersion: KNOWLEDGE_POLICY_VERSION,
      state: JSON.stringify({ proposalId: proposal.id, policyRevision: frozen.batch.policyRevision,
        exclusionRevision: frozen.batch.exclusionRevision, minimumProbability,
        proposal, sources: frozen.sources, related: frozen.related }), questions: KNOWLEDGE_QUESTIONS }, { session, signal })
    if (!result.ok) {
      if (result.code === 'audit-unavailable') {
        this.halted = true; this.error = 'audit-unavailable'; this.queued.clear(); this.publish()
      }
      return
    }
    if (signal.aborted) return
    const id = brandString<AtlasMemoryDecisionId>(result.id)
    this.auditLocations.set(id, { id: result.id, sessionId: result.sessionId, batchId: frozen.batch.id,
      connectionRevision: decision.revision })
    try {
      await this.ctx.atlasDecision.withUse({ purpose: 'knowledge', revision: decision.revision, signal }, (permitSignal) => {
        permitSignal.throwIfAborted()
        return this.ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: id,
          ifPolicyRevision: frozen.batch.policyRevision, ifExclusionRevision: frozen.batch.exclusionRevision })
      })
    } finally { this.auditLocations.delete(id) }
  }
  private async failed(id: AtlasLearningBatchId, error: LearningFailure): Promise<void> {
    if (error !== 'cancelled') this.error = error
    this.publish()
    await this.ctx.atlasMemory.setBatchState({ id, status: error === 'cancelled' ? 'paused' : 'failed', error })
  }
  private publish(): void { this.revision++; this.ctx.emit('atlas-learning/status-changed'); for (const notify of this.watchers) notify() }
}

export default AtlasLearning
