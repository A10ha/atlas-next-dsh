/** 同一领域事务内的学习许可、来源引用、提案及遗忘排除。 @module */
import { isAbsolute, resolve } from 'node:path'
import { scopeSchema } from './scope.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { MemorySnapshot, MemoryResult, MemoryGovernance, MemoryLearningSettings, MemoryFreezeRequest, MemoryFrozenBatch,
  MemoryEvidenceRef, MemoryLearningBatch, MemoryLearningRuleRequest, MemoryProposalDraft, MemoryProposal, MemoryReviewRequest,
  MemoryMaterialResolver,
  MemoryAdmissionVerifier, AtlasMemoryDecisionId, AtlasMemoryProposalId, AtlasLearningBatchId, AtlasMemoryId,
  MemoryEntry, MemoryEntity, MemoryScope, MemorySource, AtlasMemoryChangeId } from './types.ts'
import type { MemorySources, ResolvedMemorySource } from './sources.ts'
import { memorySourceId, memorySourceVersion } from './sources.ts'
import { learningGuidanceSchema, learningSettingsSchema, memoryFactTypeSchema, proposalDraftSchema } from './governance-schema.ts'
import { memoryInstantSchema } from './temporal-query.ts'
import { bindMemoryClaim, comparableMemoryFact, conflictingMemoryFacts, sameMemoryFactValue } from './fact-conflicts.ts'
import { invalidateMemoryDependencies } from './dependencies.ts'
import { applyMemoryEntitySuggestions, rebindMemoryEntities, resolveMemoryEntityId } from './entities.ts'
import { memoryEntitySelectionSchema } from './entity-schema.ts'
import { acceptKnowledgeLinks, supportsProposedLinks } from './knowledge-links.ts'
import { qualifyLearningProposal } from './learning-evidence.ts'
import { isExcludedMemorySource, memoryContainsSecret } from './source-permissions.ts'
export { isExcludedMemorySource, memoryContainsSecret } from './source-permissions.ts'
import { canSupportProposal, isActiveMemory, isDatedFact, memoryPeriodsOverlap, memoryPointKey, methodCheckState, sameMemoryScope } from './entry-state.ts'

const ok = <T>(value: T): MemoryResult<T> => ({ ok: true, value })
const fail = <T>(code: Extract<MemoryResult<T>, { ok: false }>['code']): MemoryResult<T> => ({ ok: false, code })
/** 旧库的明确安全初始值，不会授权后台发送。
 * @returns 独立可变治理状态。
 */
export function initialMemoryGovernance(): MemoryGovernance {
  return { policyRevision: 0, exclusionRevision: 0, learning: { mode: 'manual', paused: false, conversations: false,
    materials: false, model: { kind: 'current' } }, conversationsSince: null, materialsSince: null,
  temporarySessions: [], conversationExclusions: [], conversationCursors: [], batches: [], proposals: [], exclusions: [], changes: [] }
}
/** 获取当前规则；旧库读取只解释缺省，写入才物化。
 * @param state 当前领域快照。
 * @returns 当前治理状态或独立初始值。
 */
export function memoryGovernanceOf(state: MemorySnapshot): MemoryGovernance { return state.governance ?? initialMemoryGovernance() }
/** 在已有原子事务中物化治理字段。
 * @param state 可变领域副本。
 * @returns 由该副本拥有的治理状态。
 */
export function writableMemoryGovernance(state: MemorySnapshot): MemoryGovernance { return state.governance ??= initialMemoryGovernance() }
/** 找到当前启用的用户规则；缺省使用内置规则。
 * @param governance 已读治理状态。
 * @returns 实际发往提炼模型的用户规则文本。
 */
export function activeLearningGuidance(governance: MemoryGovernance): string {
  return governance.rules?.versions.find(value => value.revision === governance.rules?.active)?.guidance ?? ''
}

function advanceLearningPolicy(governance: MemoryGovernance): void {
  governance.policyRevision++
  for (const batch of governance.batches) if (batch.status === 'waiting' || batch.status === 'running') batch.status = 'paused'
  for (const proposal of governance.proposals) if (proposal.status === 'pending') proposal.status = 'stale'
}
export { sameMemoryScope } from './entry-state.ts'
interface GovernanceOwner {
  snapshot(): MemorySnapshot
  mutate<T>(operation: (state: MemorySnapshot) => MemoryResult<T>): Promise<MemoryResult<T>>
  sources: Pick<MemorySources, 'conversation' | 'pending'>
  durable(sessionId: SessionId): Promise<boolean>
  related(query: string, scope: MemoryScope): Promise<{ id: AtlasMemoryId; version: string }[]>
  limits: { maxSources: number; maxSourceChars: number; maxBatchChars: number }
}
/** 治理只经拥有者的原子写链提交，不建立另一份知识存储。 */
export class MemoryGovernanceManager {
  private material: MemoryMaterialResolver | undefined
  private admission: MemoryAdmissionVerifier | undefined
  constructor(private readonly owner: GovernanceOwner) {}
  /** 注册唯一权威素材读取器。
   * @param resolver 每次重新认定版本与许可。
   * @returns 注册的释放函数。
   */
  registerMaterialResolver(resolver: MemoryMaterialResolver): () => void {
    if (this.material !== undefined) throw new Error('Atlas memory material resolver is already registered')
    this.material = resolver
    return () => { if (this.material === resolver) this.material = undefined }
  }
  /** 注册持久决策审计读取器。
   * @param verifier 受信决策服务。
   * @returns 注册的释放函数。
   */
  registerAdmissionVerifier(verifier: MemoryAdmissionVerifier): () => void {
    if (this.admission !== undefined) throw new Error('Atlas memory admission verifier is already registered')
    this.admission = verifier
    return () => { if (this.admission === verifier) this.admission = undefined }
  }
  /** 保存后台学习许可，并让旧批次失去提交资格。
   * @param request 观察代次与明确设置。
   * @returns 新治理读回。
   */
  settings(request: { ifPolicyRevision: number; value: MemoryLearningSettings }): Promise<MemoryResult<MemoryGovernance>> {
    const parsed = learningSettingsSchema.safeParse(request.value)
    if (!parsed.success) return Promise.resolve(fail('invalid'))
    return this.owner.mutate((state) => {
      const governance = writableMemoryGovernance(state)
      if (governance.policyRevision !== request.ifPolicyRevision) return fail('conflict')
      const previous = governance.learning; const now = Date.now()
      const starting = previous.mode === 'manual' && request.value.mode !== 'manual' || previous.paused && !request.value.paused
      if (request.value.conversations && (!previous.conversations || starting)) governance.conversationsSince = now
      if (request.value.materials && (!previous.materials || starting)) governance.materialsSince = now
      governance.learning = parsed.data
      advanceLearningPolicy(governance)
      return ok(governance)
    })
  }
  /** 原子发布新规则或启用历史版本，同时使旧代次失去提交权限。
   * @param request 管理员看到的策略代次与操作。
   * @returns 新治理状态；冲突或非法规则不改写旧版本。
   */
  learningRules(request: MemoryLearningRuleRequest): Promise<MemoryResult<MemoryGovernance>> {
    const ifPolicyRevision = z.number().int().nonnegative()
    const parsed = z.discriminatedUnion('action', [
      z.object({ action: z.literal('publish'), ifPolicyRevision, guidance: learningGuidanceSchema }).strict(),
      z.object({ action: z.literal('activate'), ifPolicyRevision, revision: z.number().int().nonnegative() }).strict(),
    ]).safeParse(request)
    if (!parsed.success || parsed.data.action === 'publish' && memoryContainsSecret(parsed.data.guidance)) {
      return Promise.resolve(fail('invalid'))
    }
    const change = parsed.data
    return this.owner.mutate((state) => {
      const governance = writableMemoryGovernance(state)
      if (governance.policyRevision !== change.ifPolicyRevision) return fail('conflict')
      const ruleBook = governance.rules ??= { active: 0, versions: [] }
      if (change.action === 'activate') {
        if (change.revision !== 0 && !ruleBook.versions.some(value => value.revision === change.revision)) return fail('not-found')
        if (ruleBook.active === change.revision) return ok(governance)
        ruleBook.active = change.revision
      } else {
        if (activeLearningGuidance(governance) === change.guidance) return ok(governance)
        const revision = ruleBook.versions.reduce((latest, value) => Math.max(latest, value.revision), 0) + 1
        ruleBook.versions.push({ revision, guidance: change.guidance, at: Date.now() })
        ruleBook.active = revision
      }
      advanceLearningPolicy(governance)
      return ok(governance)
    })
  }
  /** 临时会话同时禁止读取记忆及后续学习。
   * @param request 会话、开关和观察策略代次。
   * @returns 新治理读回。
   */
  temporary(request: { sessionId: SessionId
    temporary: boolean
    ifPolicyRevision: number
    throughSeq?: number }): Promise<MemoryResult<MemoryGovernance>> {
    if (!z.object({ sessionId: z.string().min(1), temporary: z.boolean(), ifPolicyRevision: z.number().int().nonnegative(),
      throughSeq: z.number().int().optional() }).strict().safeParse(request).success) return Promise.resolve(fail('invalid'))
    return this.owner.mutate((state) => {
      const governance = writableMemoryGovernance(state)
      if (governance.policyRevision !== request.ifPolicyRevision) return fail('conflict')
      const wasTemporary = governance.temporarySessions.includes(request.sessionId)
      if (wasTemporary === request.temporary) return ok(governance)
      if (wasTemporary && !request.temporary && request.throughSeq !== undefined && request.throughSeq >= 0) {
        const ranges = governance.conversationExclusions ??= []
        const prior = ranges.find(value => value.sessionId === request.sessionId && !value.captureOnly)
        if (prior === undefined) ranges.push({ sessionId: request.sessionId, throughSeq: request.throughSeq })
        else prior.throughSeq = Math.max(prior.throughSeq, request.throughSeq)
        governance.exclusionRevision++
      }
      governance.temporarySessions = governance.temporarySessions.filter(id => id !== request.sessionId)
      if (request.temporary) governance.temporarySessions.push(request.sessionId)
      governance.policyRevision++
      for (const batch of governance.batches) if (batch.sources.some(ref => ref.kind === 'conversation'
        && ref.sessionId === request.sessionId)) {
        if (batch.status === 'waiting' || batch.status === 'running') batch.status = 'paused'
        for (const proposal of governance.proposals) if (proposal.batchId === batch.id
          && proposal.status === 'pending') proposal.status = 'stale'
      }
      return ok(governance)
    })
  }
  /** 冻结已获准原文的地址；原文由调用方记入学习 Session。
   * @param request 稳定批次、来源地址与观察策略。
   * @returns 同一提交的批次与有界原文。
   */
  async freeze(request: MemoryFreezeRequest): Promise<MemoryResult<MemoryFrozenBatch>> {
    const beforeState = this.owner.snapshot()
    if (!beforeState.controls.capture) return fail('capture-disabled')
    const before = memoryGovernanceOf(beforeState)
    if (!this.enabled(before) || request.ifPolicyRevision !== before.policyRevision) return fail('policy-changed')
    const sources: ResolvedMemorySource[] = []
    try {
      if (request.conversation !== undefined) {
        if (!before.learning.conversations || beforeState.controls.sessions[request.conversation.sessionId]?.capture === false ||
          before.temporarySessions.includes(request.conversation.sessionId)) return fail('permission-denied')
        for (const messageId of [...new Set(request.conversation.messageIds)]) {
          const source = await this.owner.sources.conversation(request.conversation.sessionId, messageId)
          if (source === null || source.at <= (before.conversationsSince ?? Infinity)) return fail('source-unavailable')
          sources.push(source)
        }
      }
      for (const address of request.materials ?? []) {
        if (!before.learning.materials) return fail('permission-denied')
        const source = await this.material?.read(address.id)
        if (source === undefined || source === null || !source.allowed || source.version !== address.ifVersion ||
          source.updatedAt <= (before.materialsSince ?? Infinity)) return fail('source-unavailable')
        sources.push({ ref: { kind: 'material', id: memorySourceId('material', source.id), version: source.version, materialId: source.id },
          title: source.title, text: source.text, scope: source.scope, at: source.updatedAt })
      }
    } catch (_error) { return fail('source-unavailable') }
    const first = sources[0]
    if (first === undefined || sources.length > this.owner.limits.maxSources ||
      sources.some(source => source.text.trim() === '' || source.text.length > this.owner.limits.maxSourceChars
        || memoryContainsSecret(source.text)) ||
      sources.reduce((sum, source) => sum + source.text.length, 0) > this.owner.limits.maxBatchChars) return fail('invalid')
    if (sources.some(source => !sameMemoryScope(first.scope, source.scope))) return fail('invalid')
    const relatedTargets = await this.owner.related(sources.map(source => source.text).join('\n'), first.scope)
    return this.owner.mutate((state) => {
      const governance = writableMemoryGovernance(state)
      if (!this.enabled(governance) || governance.policyRevision !== request.ifPolicyRevision) return fail('policy-changed')
      if (!state.controls.capture || sources.some(source => source.ref.kind === 'conversation'
        && state.controls.sessions[source.ref.sessionId]?.capture === false)) return fail('capture-disabled')
      if (!this.materialSourcesCurrent(sources.map(source => source.ref))) return fail('source-unavailable')
      if (sources.some(source => isExcludedMemorySource(governance, source.ref))) return fail('excluded')
      const refs = sources.map(source => source.ref)
      const existing = governance.batches.find(batch => batch.id === request.id)
      if (existing !== undefined && JSON.stringify(existing.sources) !== JSON.stringify(refs)) return fail('conflict')
      const narrow = existing !== undefined && !sameMemoryScope(existing.scope, first.scope)
      if (narrow && (existing.scope.kind !== 'personal' || first.scope.kind !== 'session' ||
        existing.status === 'completed' || governance.proposals.some(proposal => proposal.batchId === existing.id))) return fail('conflict')
      let remaining = this.owner.limits.maxBatchChars - sources.reduce((sum, source) => sum + source.text.length, 0)
      const related: MemoryFrozenBatch['related'] = []
      for (const target of relatedTargets) {
        const entry = state.entries.find(value => value.id === target.id && value.version === target.version)
        if (entry === undefined || !(isActiveMemory(entry) || isDatedFact(entry)) || !sameMemoryScope(entry.scope, first.scope) ||
          entry.text.length > remaining) continue
        const { id, version, kind, title, text, scope, validFrom, validUntil, fact } = entry
        related.push({ id, version, kind, title, text, scope, validFrom, validUntil, fact }); remaining -= text.length
        if (related.length >= this.owner.limits.maxSources) break
      }
      const batch: MemoryLearningBatch = existing ?? { id: request.id, policyRevision: governance.policyRevision,
        exclusionRevision: governance.exclusionRevision,
        ...(governance.rules === undefined ? {} : { ruleRevision: governance.rules.active }),
        sources: refs, scope: first.scope, targets: related.map(({ id,
          version }) => ({ id, version })),
        status: 'waiting', at: Date.now(), updatedAt: Date.now() }
      if (narrow) {
        batch.scope = first.scope
        batch.targets = related.map(({ id, version }) => ({ id, version }))
      }
      if (existing === undefined) governance.batches.push(batch)
      const cursors = governance.conversationCursors ??= []
      for (const ref of refs) if (ref.kind === 'conversation') {
        const cursor = cursors.find(value => value.sessionId === ref.sessionId)
        if (cursor === undefined) cursors.push({ sessionId: ref.sessionId, lastCapturedSeq: ref.seq })
        else cursor.lastCapturedSeq = Math.max(cursor.lastCapturedSeq, ref.seq)
      }
      return ok({ batch, sources: sources.map(({ ref, title, text, scope, at }) => ({ ref, title, text, scope, at })), related })
    })
  }
  /** 先跳过不可学习来源，再选择能完整冻结的一批；只读检查不复制原文。
   * @param sessionId 原生本人会话。
   * @param beforeSeq 不包含的恢复水位。
   * @returns 当前许可和预算内的消息身份。
   */
  async pendingConversationSources(sessionId: SessionId, beforeSeq: number): Promise<MessageId[]> {
    const state = this.owner.snapshot(); const governance = memoryGovernanceOf(state)
    if (!state.controls.capture || state.controls.sessions[sessionId]?.capture === false || !this.enabled(governance) ||
      !governance.learning.conversations || governance.temporarySessions.includes(sessionId) ||
      governance.conversationsSince === null) return []
    const afterSeq = Math.max(governance.conversationCursors?.find(value => value.sessionId === sessionId)?.lastCapturedSeq ?? -1,
      (governance.conversationExclusions ?? []).reduce((seq, range) =>
        range.sessionId === sessionId ? Math.max(seq, range.throughSeq) : seq, -1))
    const limits = this.owner.limits
    return this.owner.sources.pending(sessionId, { afterSeq, since: governance.conversationsSince, beforeSeq,
      limit: limits.maxSources, maxChars: limits.maxBatchChars, accept: (text, ref) => text.trim() !== '' &&
        text.length <= Math.min(limits.maxSourceChars, limits.maxBatchChars) && !memoryContainsSecret(text) &&
        !isExcludedMemorySource(governance, ref) })
  }
  /** 后台状态只标记运行，不提升知识生效状态。
   * @param request 批次状态及真实学习 Session。
   * @returns 持久批次。
   */
  setBatchState(request: { id: AtlasLearningBatchId
    status: MemoryLearningBatch['status']
    sessionId?: SessionId
    screenedOneOff?: number
    error?: string }): Promise<MemoryResult<MemoryLearningBatch>> {
    return this.owner.mutate((state) => {
      const governance = writableMemoryGovernance(state); const batch = governance.batches.find(value => value.id === request.id)
      if (batch === undefined) return fail('not-found')
      if (request.status === 'running' && (!this.enabled(governance) || batch.policyRevision !== governance.policyRevision ||
        batch.exclusionRevision !== governance.exclusionRevision)) return fail('policy-changed')
      batch.status = request.status; batch.updatedAt = Date.now()
      if (request.status === 'running' || request.status === 'completed' || request.status === 'review') delete batch.error
      if (request.sessionId !== undefined) batch.sessionId = request.sessionId
      if (request.screenedOneOff !== undefined) batch.screenedOneOff = request.screenedOneOff
      if (request.error !== undefined) batch.error = request.error.slice(0, 2000)
      return ok(batch)
    })
  }
  /** 策略、来源和范围按整批核对，有效候选在一次事务中提交。
   * @param request 本批模型生成的有限提案。
   * @returns 等待人工或独立自动准入的提案。
   */
  async submit(request: { batchId: AtlasLearningBatchId; proposals: MemoryProposalDraft[] }): Promise<MemoryResult<MemoryProposal[]>> {
    const parsed = z.array(proposalDraftSchema).max(this.owner.limits.maxSources).safeParse(request.proposals)
    if (!parsed.success) return fail('invalid')
    const prior = memoryGovernanceOf(this.owner.snapshot())
    const replay = parsed.data.map(draft => prior.proposals.find(value => value.id === draft.id && value.batchId === request.batchId &&
      value.inputHash === memorySourceVersion(JSON.stringify(draft))))
    if (parsed.data.length > 0 && replay.every(value => value !== undefined)) return ok(replay)
    const batch = prior.batches.find(value => value.id === request.batchId)
    if (batch === undefined) return fail('not-found')
    const sources = await this.resolve(batch.sources)
    if (sources === null) return fail('source-unavailable')
    return this.owner.mutate((state) => {
      const governance = writableMemoryGovernance(state)
      const current = governance.batches.find(value => value.id === request.batchId)
      if (current === undefined || !this.batchCurrent(governance, current) || !state.controls.capture ||
        current.sources.some(ref => ref.kind === 'conversation' && state.controls.sessions[ref.sessionId]?.capture === false)) return fail('policy-changed')
      if (!this.materialSourcesCurrent(current.sources)) return fail('source-unavailable')
      const values: MemoryProposal[] = []
      let rejected: 'invalid' | 'conflict' | undefined
      for (const draft of parsed.data) {
        if (!sameMemoryScope(draft.scope, current.scope)) return fail('invalid')
        const decision = this.checkProposal(state, current, sources, draft)
        if (decision !== undefined) { rejected ??= decision; continue }
        const existing = governance.proposals.find(value => value.id === draft.id)
        if (existing !== undefined) {
          if (existing.batchId !== request.batchId || existing.inputHash !== memorySourceVersion(JSON.stringify(draft))) return fail('conflict')
          values.push(existing); continue
        }
        const qualified = qualifyLearningProposal(draft, sources)
        if (qualified === undefined) continue
        const proposal: MemoryProposal = { ...qualified, batchId: request.batchId, inputHash: memorySourceVersion(JSON.stringify(draft)),
          status: 'pending', at: Date.now() }
        governance.proposals.push(proposal); values.push(proposal)
      }
      if (values.length === 0 && rejected !== undefined) return fail(rejected)
      current.status = values.some(value => value.status === 'pending') ? 'review' : 'completed'; current.updatedAt = Date.now()
      return ok(values)
    })
  }

  private checkProposal(state: MemorySnapshot, current: MemoryLearningBatch, sources: MemoryFrozenBatch['sources'],
    draft: MemoryProposalDraft): 'invalid' | 'conflict' | undefined {
    if (draft.kind !== 'fact' && draft.factType !== undefined) return 'invalid'
    if (draft.effectiveDate !== undefined && (draft.kind !== 'fact' || draft.change === 'support' || draft.change === 'create' && !draft.claim) ||
      draft.endDate !== undefined && (draft.change !== 'create' || draft.effectiveDate === undefined)) return 'invalid'
    const claim = draft.claim
    if (claim !== undefined && (draft.kind !== 'fact' || !draft.citations.some(citation =>
      citation.quote.includes(claim.subject) && citation.quote.includes(claim.value)) ||
      memoryContainsSecret(`${claim.subject}\n${claim.property}\n${claim.value}`))) return 'invalid'
    if ([draft.text, draft.title, draft.reason].some(memoryContainsSecret) ||
      draft.citations.some(citation => !sources.some(source =>
        source.ref.id === citation.sourceId && source.text.includes(citation.quote)))) return 'invalid'
    if (!supportsProposedLinks(draft, current)) return 'invalid'
    const suggestions = draft.entitySuggestions ?? []
    if (suggestions.length > this.owner.limits.maxSources || new Set(suggestions.map(value => value.key)).size !== suggestions.length ||
      suggestions.some(suggestion => suggestion.aliases.length > this.owner.limits.maxSources ||
        !draft.citations.some(citation => citation.sourceId === suggestion.sourceId && citation.quote.includes(suggestion.quote)) ||
        [suggestion.name, ...suggestion.aliases].some(name =>
          !suggestion.quote.normalize('NFKC').toLocaleLowerCase().includes(name.normalize('NFKC').toLocaleLowerCase())) ||
        memoryContainsSecret(suggestion.name + '\n' + suggestion.description + '\n' + suggestion.aliases.join('\n')))) return 'invalid'
    if (draft.change !== 'create' && !state.entries.some(entry => entry.id === draft.targetId && entry.version === draft.ifVersion &&
      entry.status !== 'forgotten' && entry.kind === draft.kind && current.targets.some(target => target.id === entry.id
        && target.version === entry.version))) return 'conflict'
    return undefined
  }
  /** 试跑只核对证据与目标，不提交提案或游标。
   * @param frozen 试跑者明确提交的来源。
   * @param proposals 解析后的试跑候选。
   * @returns 当前通过正式内容核验的候选。
   */
  previewProposals(frozen: MemoryFrozenBatch, proposals: readonly MemoryProposalDraft[]): MemoryProposalDraft[] {
    const state = this.owner.snapshot()
    return proposals.flatMap((draft) => {
      if (!sameMemoryScope(draft.scope, frozen.batch.scope) ||
        this.checkProposal(state, frozen.batch, frozen.sources, draft) !== undefined) return []
      return qualifyLearningProposal(draft, frozen.sources) ?? []
    })
  }
  /** 人工审核引用不变，修改后接受仍比较原目标版本。
   * @param request 当前策略、明确审核动作及可选内容修订。
   * @returns 提案的真实最终状态。
   */
  async review(request: MemoryReviewRequest): Promise<MemoryResult<MemoryProposal>> {
    const parsed = z.object({ id: z.string().min(1), ifPolicyRevision: z.number().int().nonnegative(), action: z.enum(['accept', 'ignore',
      'block-source']),
    supportTarget: z.object({ id: z.string().min(1), version: z.string().min(1) }).strict().optional(),
    replaceTarget: z.object({ id: z.string().min(1), version: z.string().min(1) }).strict().optional(),
    effectiveFrom: memoryInstantSchema.optional(),
    effectiveUntil: memoryInstantSchema.optional(),
    revision: z.object({ title: z.string().trim().min(1).max(240), text: z.string().trim().min(1).max(32000),
      scope: scopeSchema, kind: z.enum(['original', 'fact', 'profile', 'method']).optional(),
      factType: memoryFactTypeSchema.nullable().optional() }).strict().optional(), entitySelections: z.array(memoryEntitySelectionSchema)
      .max(this.owner.limits.maxSources).optional(), linkSelections: z.array(z.number().int().nonnegative()).max(12).optional() })
      .strict().safeParse(request)
    if (!parsed.success || request.supportTarget && (request.action !== 'accept' || request.revision !== undefined) ||
      request.effectiveFrom !== undefined && (request.action !== 'accept' || request.supportTarget !== undefined) ||
      request.replaceTarget !== undefined && (request.action !== 'accept' || request.effectiveFrom === undefined || request.supportTarget !== undefined) ||
      request.linkSelections?.length && request.action !== 'accept') return fail('invalid')
    request = { ...request, revision: parsed.data.revision, entitySelections: parsed.data.entitySelections }
    const state = this.owner.snapshot(); const governance = memoryGovernanceOf(state)
    const proposal = governance.proposals.find(value => value.id === request.id)
    if (proposal === undefined) return fail('not-found')
    if (proposal.status === 'accepted' && request.action === 'accept') return ok(proposal)
    const batch = governance.batches.find(value => value.id === proposal.batchId)
    if (batch === undefined) return fail('not-found')
    const available = request.action !== 'accept' || await this.resolve(batch.sources) !== null
    const result = await this.owner.mutate<MemoryProposal | null>((current) => {
      if (request.action === 'accept' && this.staleSourceProposal(current, request.id, available)) return ok(null)
      const proposal = memoryGovernanceOf(current).proposals.find(value => value.id === request.id)
      const linkEvidence = request.linkSelections?.length && proposal?.status === 'pending' ? structuredClone(proposal) : undefined
      const saved = this.applyReview(current, request, 'review')
      if (!saved.ok || linkEvidence === undefined) return saved
      const entry = current.entries.find(value => value.id === saved.value.resultId)
      if (entry === undefined) return fail('conflict')
      const selectedEntities = new Set((request.entitySelections ?? []).flatMap(value =>
        value.entityId === undefined ? [] : [value.entityId]))
      const linked = acceptKnowledgeLinks(current, linkEvidence, entry, request.linkSelections ?? [], selectedEntities)
      return linked.ok ? saved : linked
    })
    return result.ok ? result.value === null ? fail('source-unavailable') : ok(result.value) : result
  }
  /** 自动准入只消费受信服务的持久审计，逐项重查全部维度。
   * @param request 确切提案、审计身份和观察代次。
   * @returns 自动准入结果或保守拒绝。
   */
  async admit(request: { id: AtlasMemoryProposalId
    decisionId: AtlasMemoryDecisionId
    ifPolicyRevision: number
    ifExclusionRevision: number }): Promise<MemoryResult<MemoryProposal>> {
    const committed = memoryGovernanceOf(this.owner.snapshot()).proposals.find(value => value.id === request.id &&
      value.status === 'accepted' && value.decisionId === request.decisionId)
    if (committed !== undefined) return ok(committed)
    const decision = await this.admission?.read(request.decisionId)
    if (decision === undefined || decision === null || decision.id !== request.decisionId || decision.proposalId !== request.id ||
      decision.policyRevision !== request.ifPolicyRevision || decision.questionVersion === '' || decision.model === '' ||
      !Number.isFinite(decision.minimumProbability) || decision.minimumProbability <= 0 || decision.minimumProbability > 1 ||
      decision.value.choice !== 'durable' || decision.support.choice !== 'supported' ||
      !['new', 'support', 'duplicate'].includes(decision.relation.choice) || decision.scope.choice !== 'same'
        || decision.impact.choice !== 'ordinary' ||
      [decision.value, decision.support, decision.relation, decision.scope, decision.impact].some(value =>
        !Number.isFinite(value.probability) || value.probability < decision.minimumProbability || value.probability > 1) ||
      !await this.owner.durable(decision.sessionId)) return fail('permission-denied')
    const governance = memoryGovernanceOf(this.owner.snapshot())
    const proposal = governance.proposals.find(value => value.id === request.id)
    const batch = governance.batches.find(value => value.id === proposal?.batchId)
    if (batch === undefined || proposal === undefined || proposal.kind !== 'fact' || proposal.change === 'revise' || proposal.claim !== undefined ||
      (proposal.entitySuggestions?.length ?? 0) > 0 || (proposal.linkSuggestions?.length ?? 0) > 0 ||
      !sameMemoryScope(proposal.scope, batch.scope)) return fail('permission-denied')
    const available = await this.resolve(batch.sources) !== null
    const result = await this.owner.mutate<MemoryProposal | null>((state) => {
      const rules = writableMemoryGovernance(state)
      if (this.staleSourceProposal(state, request.id, available)) return ok(null)
      if (this.admission?.isCurrent(decision) !== true) return fail('permission-denied')
      if (!state.controls.capture || batch.sources.some(ref => ref.kind === 'conversation'
        && state.controls.sessions[ref.sessionId]?.capture === false) ||
        rules.learning.mode !== 'automatic' || rules.learning.paused || activeLearningGuidance(rules) !== ''
          || rules.exclusionRevision !== request.ifExclusionRevision) return fail('policy-changed')
      if (proposal.status === 'pending') {
        if (proposal.change === 'support' && decision.relation.choice === 'new') return fail('permission-denied')
        if (proposal.change === 'create' && decision.relation.choice !== 'new') {
          const key = memoryPointKey(proposal)
          if (!state.entries.some(entry => entry.status !== 'forgotten' && memoryPointKey(entry) === key)) return fail('permission-denied')
        }
      }
      const result = this.applyReview(state, { id: request.id, action: 'accept', ifPolicyRevision: request.ifPolicyRevision }, 'automatic')
      if (result.ok) {
        result.value.decisionId = request.decisionId
        const change = rules.changes.find(value => value.id === String(request.id))
        if (change !== undefined) change.decisionId = request.decisionId
      }
      return result
    })
    return result.ok ? result.value === null ? fail('source-unavailable') : ok(result.value) : result
  }
  /** 核对当前素材拥有者确认的版本。
   * @param refs 已绑定的来源。
   * @returns 全部素材仍可用且版本相同。
   */
  materialSourcesCurrent(refs: readonly MemoryEvidenceRef[]): boolean {
    return refs.every(ref => ref.kind !== 'material' || this.material?.current(ref) === true)
  }
  private staleSourceProposal(state: MemorySnapshot, id: AtlasMemoryProposalId, available: boolean): boolean {
    const governance = writableMemoryGovernance(state)
    const proposal = governance.proposals.find(value => value.id === id)
    const batch = governance.batches.find(value => value.id === proposal?.batchId)
    if (proposal?.status !== 'pending' || batch === undefined || available && this.materialSourcesCurrent(batch.sources)) return false
    proposal.status = 'stale'
    return true
  }
  private applyReview(state: MemorySnapshot, request: MemoryReviewRequest, basis: 'review' | 'automatic'): MemoryResult<MemoryProposal> {
    const governance = writableMemoryGovernance(state); const proposal = governance.proposals.find(value => value.id === request.id)
    if (proposal === undefined) return fail('not-found')
    if (proposal.status === 'accepted' && request.action === 'accept') return ok(proposal)
    if (request.action === 'ignore') {
      proposal.status = 'ignored'; proposal.title = ''; proposal.text = ''; proposal.reason = ''; proposal.citations = []
      delete proposal.effectiveDate
      delete proposal.endDate
      delete proposal.claim; delete proposal.linkSuggestions
      proposal.entitySuggestions = []; return ok(proposal) }
    const batch = governance.batches.find(value => value.id === proposal.batchId)
    if (batch === undefined) return fail('not-found')
    if (request.action === 'block-source') {
      const refs = batch.sources.filter(value => proposal.citations.some(citation => citation.sourceId === value.id))
      for (const ref of refs) this.exclude(governance, ref)
      this.invalidateProposals(governance); proposal.status = 'ignored'; return ok(proposal)
    }
    if (proposal.status !== 'pending' || governance.policyRevision !== request.ifPolicyRevision || !this.batchCurrent(governance,
      batch)) return fail('policy-changed')
    const revision = request.revision ?? proposal
    if (revision.text.trim() === '' || revision.title.trim() === '' || memoryContainsSecret(revision.text) ||
      memoryContainsSecret(revision.title) ||
      (revision.scope.kind === 'project' && (!isAbsolute(revision.scope.key)
        || resolve(revision.scope.key) !== revision.scope.key))) return fail('invalid')
    if (request.revision?.kind !== undefined && request.revision.kind !== proposal.kind) {
      if (proposal.change !== 'create' || proposal.claim !== undefined || proposal.effectiveDate !== undefined) return fail('invalid')
      proposal.kind = request.revision.kind
      delete proposal.factType
    }
    const refs = batch.sources.filter(ref => proposal.citations.some(citation => citation.sourceId === ref.id))
    const source: MemorySource = { text: proposal.citations.map(citation => citation.quote).join('\n'), label: revision.title, refs }
    const targetId = request.replaceTarget?.id ?? proposal.targetId
    const prior = targetId === undefined ? undefined : state.entries.find(entry => entry.id === targetId)
    let entry: MemoryEntry
    let selections = request.entitySelections ?? []
    let actualChange: 'create' | 'revise' | 'support' = proposal.change
    const effectiveFrom = request.effectiveFrom
    if (proposal.effectiveDate !== undefined && effectiveFrom === undefined) return fail('invalid')
    const claim = proposal.claim
    const fact = claim === undefined ? undefined : bindMemoryClaim(state, revision.scope, claim)
    if (claim !== undefined && (!revision.text.includes(claim.value) || !sameMemoryScope(batch.scope, revision.scope))) return fail('invalid')
    const datedAddition = effectiveFrom !== undefined && proposal.change === 'create' && request.replaceTarget === undefined && claim !== undefined
    if (request.effectiveUntil !== undefined &&
      (!datedAddition || effectiveFrom >= request.effectiveUntil) ||
      proposal.endDate !== undefined && datedAddition && request.effectiveUntil === undefined) return fail('invalid')
    const period = { validFrom: effectiveFrom ?? (proposal.change === 'create' ? Date.now() : prior?.validFrom),
      validUntil: datedAddition ? request.effectiveUntil : prior?.validUntil }
    const conflicts = fact === undefined ? [] : conflictingMemoryFacts(state, revision.scope, fact, period)
    if (request.replaceTarget !== undefined) {
      if (proposal.change !== 'create' || !conflicts.some(entry => entry.id === request.replaceTarget?.id &&
        entry.version === request.replaceTarget.version)) return fail('conflict')
    }
    if (conflicts.some(entry => entry.id !== prior?.id)) return fail('conflict')
    const supportTarget = request.supportTarget
    const selected = supportTarget && state.entries.find(value => value.id === supportTarget.id && value.version === supportTarget.version)
    if (supportTarget && (!selected || !canSupportProposal(selected, proposal, batch))) return fail('conflict')
    if (effectiveFrom !== undefined && !datedAddition) {
      if (basis !== 'review' || proposal.change !== 'revise' && request.replaceTarget === undefined || proposal.kind !== 'fact' ||
        prior === undefined || !sameMemoryScope(prior.scope, batch.scope) || !sameMemoryScope(prior.scope, revision.scope)) return fail('invalid')
      if (prior.version !== (request.replaceTarget?.version ?? proposal.ifVersion)) return fail('conflict')
      if (!isActiveMemory(prior, effectiveFrom) || prior.validFrom === effectiveFrom || memoryPointKey(prior) ===
        memoryPointKey({ ...revision, kind: proposal.kind })) return fail('invalid')
      const now = Date.now()
      const seriesId = prior.seriesId ?? prior.id
      const period = { validFrom: effectiveFrom, validUntil: prior.validUntil }
      if (state.entries.some(value => value.id !== prior.id && value.seriesId === seriesId && value.status !== 'forgotten' &&
        sameMemoryScope(value.scope, prior.scope) && memoryPeriodsOverlap(value, period))) return fail('conflict')
      // 两段共用交接时刻。旧正文和原有实体关系保持可追溯，实体选择只应用到新事实。
      entry = { id: randomUUID() as AtlasMemoryId, kind: proposal.kind, scope: revision.scope, title: revision.title, text: revision.text,
        source, ...period, seriesId, revision: 1, version: randomUUID(), status: 'confirmed', enabled: true, history: [], entities: [],
        validations: [], reusedSessions: [], createdAt: now, updatedAt: now }
      prior.seriesId = seriesId; prior.validUntil = effectiveFrom; prior.version = randomUUID(); prior.updatedAt = now
      if (prior.fact === undefined && fact !== undefined) prior.fact = comparableMemoryFact(state, prior, fact)
      state.entries.push(entry)
      actualChange = 'revise'
    } else if (proposal.change === 'create') {
      const key = memoryPointKey({ ...revision, kind: proposal.kind })
      const duplicate = selected ?? state.entries.find(value => value.status !== 'forgotten' && memoryPointKey(value) === key &&
        (!datedAddition || memoryPeriodsOverlap(value, period))) ?? (fact === undefined || datedAddition ? undefined :
        state.entries.find(value => value.kind === 'fact' && sameMemoryScope(value.scope, revision.scope) && isActiveMemory(value) &&
          sameMemoryFactValue(state, value, fact)))
      if (datedAddition && duplicate !== undefined) return fail('conflict')
      if (duplicate !== undefined) {
        entry = duplicate; actualChange = 'support'
        if (entry.enabled && entry.status === 'candidate') entry.status = 'confirmed'
        const combined = entry.source.text.includes(source.text) ? entry.source.text : entry.source.text + '\n' + source.text
        if (combined.length > 64000) return fail('invalid')
        entry.source.text = combined
        entry.source.refs = [...new Map([...(entry.source.refs ?? []), ...refs].map(ref => [ref.id + ':' + ref.version, ref])).values()]
        entry.version = randomUUID(); entry.updatedAt = Date.now()
      }
      else {
        const now = Date.now()
        entry = { id: randomUUID() as AtlasMemoryId, kind: proposal.kind, scope: revision.scope, title: revision.title, text: revision.text,
          source, revision: 1, version: randomUUID(), status: 'confirmed', enabled: true, history: [], entities: [], validations: [],
          reusedSessions: [], createdAt: now, updatedAt: now,
          ...(datedAddition ? { validFrom: effectiveFrom, validUntil: request.effectiveUntil } : {}) }
        state.entries.push(entry)
      }
    } else {
      if (prior === undefined || prior.version !== proposal.ifVersion || prior.status === 'forgotten') return fail('conflict')
      entry = prior
      if (proposal.change === 'revise') {
        const selected: MemoryEntity[] = []
        const canonicals: MemoryEntity[] = []
        for (const id of entry.entities) {
          const entity = state.entities.find(value => value.id === id)
          const canonicalId = resolveMemoryEntityId(state, id)
          const canonical = state.entities.find(value => value.id === canonicalId)
          if (entity === undefined || canonical === undefined || !sameMemoryScope(entity.scope, revision.scope)) continue
          selected.push(structuredClone(entity)); canonicals.push(structuredClone(canonical))
        }
        for (const selection of selections) if (selection.entityId !== undefined) {
          const entity = state.entities.find(value => value.id === selection.entityId)
          if (entity === undefined || entity.removed || entity.mergedInto !== undefined ||
            !sameMemoryScope(entity.scope, revision.scope)) return fail('invalid')
          if ((entity.revision ?? 1) !== selection.ifRevision) return fail('conflict')
          selected.push(structuredClone(entity))
        }
        entry.history.push({ revision: entry.revision, title: entry.title, text: entry.text, scope: entry.scope,
          source: entry.source, methodPlan: entry.methodPlan, methodAdoption: entry.methodAdoption,
          validFrom: entry.validFrom, validUntil: entry.validUntil,
          at: entry.updatedAt })
        entry.revision++; entry.title = revision.title; entry.text = revision.text; entry.scope = revision.scope; entry.source = source
        delete entry.methodPlan; invalidateMemoryDependencies(state, entry.id)
        const rebound = rebindMemoryEntities(state, entry, selected, canonicals)
        if (!rebound.ok) return rebound
        const revisions = new Map(state.entities.map(entity => [entity.id, entity.revision]))
        selections = selections.map(selection => selection.entityId === undefined ? selection : { ...selection,
          ifRevision: revisions.get(selection.entityId) })
      } else {
        const combined = entry.source.text.includes(source.text) ? entry.source.text : entry.source.text + '\n' + source.text
        if (combined.length > 64000) return fail('invalid')
        entry.source.text = combined
        entry.source.refs = [...new Map([...(entry.source.refs ?? []), ...refs].map(ref => [ref.id + ':' + ref.version, ref])).values()]
      }
      entry.version = randomUUID(); entry.updatedAt = Date.now()
    }
    if (entry.kind === 'method' && entry.enabled && entry.status !== 'withdrawn') {
      if (methodCheckState(entry) === 'failed') return fail('validation-required')
      entry.status = 'confirmed'
      entry.methodAdoption = { revision: entry.revision, origin: 'review', at: Date.now() }
    }
    const entities = applyMemoryEntitySuggestions(state, entry, proposal.entitySuggestions ?? [], selections)
    if (!entities.ok) return entities
    const factType = request.revision?.factType === undefined ? proposal.factType : request.revision.factType
    if (entry.kind === 'fact' && actualChange !== 'support') {
      if (factType === null) delete entry.factType
      else if (factType !== undefined) entry.factType = factType
    }
    if (claim !== undefined) {
      const bound = bindMemoryClaim(state, revision.scope, claim)
      if (bound !== undefined) {
        if (actualChange === 'support' && entry.fact !== undefined && !sameMemoryFactValue(state, entry, bound)) return fail('conflict')
        if (conflictingMemoryFacts(state, revision.scope, bound, { validFrom: entry.validFrom ?? period.validFrom,
          validUntil: entry.validUntil }).some(value => value.id !== entry.id && value.id !== prior?.id)) return fail('conflict')
        entry.fact = bound
        if (!entry.entities.includes(bound.subjectId)) entry.entities.push(bound.subjectId)
      }
    } else if (actualChange === 'revise' && effectiveFrom === undefined) delete entry.fact
    proposal.status = 'accepted'; proposal.resultId = entry.id; proposal.resultRevision = entry.revision
    const action = actualChange
    const undo = effectiveFrom !== undefined ? undefined : action === 'create' ? { action: 'disable' as const } :
      action === 'revise' ? { action: 'rollback' as const, revision: entry.revision - 1 } : undefined
    governance.changes.push({ id: proposal.id as string as AtlasMemoryChangeId, entryId: entry.id, revision: entry.revision,
      version: entry.version, action, basis, at: Date.now(), ...(undo === undefined ? {} : { undo }) })
    proposal.text = ''; proposal.citations = []; proposal.reason = ''; proposal.entitySuggestions = []
    delete proposal.effectiveDate
    delete proposal.endDate
    delete proposal.claim
    delete proposal.linkSuggestions
    if (!governance.proposals.some(value => value.batchId === batch.id && value.status === 'pending')) batch.status = 'completed'
    return ok(proposal)
  }
  /** 遗忘后排除全部已知支撑，删除未提交提案中的相关正文。
   * @param state 同一原子事务的副本。
   * @param entry 即将遗忘的知识。
   */
  forget(state: MemorySnapshot, entry: MemoryEntry): void {
    const governance = writableMemoryGovernance(state)
    const sources = [entry.source, ...entry.history.map(version => version.source),
      ...entry.observations?.map(version => version.source) ?? []]
    for (const source of sources) {
      for (const ref of source.refs ?? []) this.exclude(governance, ref)
      if ((source.refs?.length ?? 0) === 0 && source.sessionId !== undefined) {
        governance.exclusions.push({ sourceId: memorySourceId('conversation', source.messageId ?? source.sessionId),
          version: memorySourceVersion(source.text), at: Date.now(), allVersions: true,
          ...(source.messageId === undefined ? { sessionId: source.sessionId } : {}) })
        governance.exclusionRevision++
      }
    }
    this.invalidateProposals(governance, entry.id)
    invalidateMemoryDependencies(state, entry.id)
  }
  private invalidateProposals(governance: MemoryGovernance, id?: AtlasMemoryId): void {
    for (const proposal of governance.proposals) {
      const batch = governance.batches.find(value => value.id === proposal.batchId)
      if ((id !== undefined && (proposal.targetId === id || proposal.resultId === id)) || proposal.citations.some(citation =>
        batch?.sources.some(ref => ref.id === citation.sourceId && isExcludedMemorySource(governance, ref)))) {
        if (proposal.status === 'pending') proposal.status = 'stale'
        proposal.text = ''; proposal.title = ''; proposal.reason = ''; proposal.citations = []; proposal.entitySuggestions = []
        delete proposal.effectiveDate
        delete proposal.endDate
        delete proposal.claim
        delete proposal.linkSuggestions
      }
    }
    for (const batch of governance.batches) if (batch.sources.some(ref => isExcludedMemorySource(governance, ref)) &&
      (batch.status === 'waiting' || batch.status === 'running')) batch.status = 'cancelled'
  }
  private exclude(governance: MemoryGovernance, ref: MemoryEvidenceRef): void {
    if (!isExcludedMemorySource(governance, ref, 'explicit')) { governance.exclusions.push({ sourceId: ref.id, version: ref.version, at: Date.now() })
      governance.exclusionRevision++ }
  }
  private enabled(governance: MemoryGovernance): boolean { return governance.learning.mode !== 'manual' && !governance.learning.paused }
  private batchCurrent(governance: MemoryGovernance, batch: MemoryLearningBatch): boolean {
    return batch.status !== 'paused' && batch.status !== 'cancelled' && batch.status !== 'failed' &&
      this.enabled(governance) && governance.policyRevision === batch.policyRevision
        && governance.exclusionRevision === batch.exclusionRevision &&
      batch.sources.every(ref => !isExcludedMemorySource(governance, ref) && (ref.kind === 'material' ? governance.learning.materials :
        governance.learning.conversations && !governance.temporarySessions.includes(ref.sessionId)))
  }
  private async resolve(refs: MemoryEvidenceRef[]): Promise<ResolvedMemorySource[] | null> {
    const result: ResolvedMemorySource[] = []
    try {
      for (const ref of refs) {
        if (ref.kind === 'conversation') {
          const source = await this.owner.sources.conversation(ref.sessionId, ref.messageId)
          if (source === null || source.ref.version !== ref.version) return null
          result.push(source)
        } else {
          const source = await this.material?.read(ref.materialId)
          if (source === undefined || source === null || !source.allowed || source.version !== ref.version) return null
          result.push({ ref, title: source.title, text: source.text, scope: source.scope, at: source.updatedAt })
        }
      }
      return result
    } catch (_error) { return null }
  }
}
