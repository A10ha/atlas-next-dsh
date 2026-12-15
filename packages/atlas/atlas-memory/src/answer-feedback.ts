/** 原生评分确认后整理选中的回答，提交与撤销共用记忆事务。 @module */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { AnswerFeedback, AnswerFeedbackRequest, AtlasMemoryId, MemoryEntry, MemoryResult, MemorySnapshot } from './types.ts'
import { agreedSchedules, hasDistinctSchedule } from './scheduled-facts.ts'
import { isActiveMemory, memoryPointKey } from './entry-state.ts'
import { activeLearningGuidance, memoryGovernanceOf, sameMemoryScope, isExcludedMemorySource, memoryContainsSecret } from './governance.ts'
import { answerLearningPrompt, answerStatements, readAnswerLearning, withdrawAnswerCandidates, answerQueryHash,
  answerReviewPrompt, reviewedAnswerPoints } from './answer-learning.ts'
import type { AnswerLearningSource, MemorySources } from './sources.ts'
import { applyMemoryEntitySuggestions } from './entities.ts'
import { suggestedEntitySelections } from './entity-selection.ts'

type Model = { provider: string; model: string }
type Address = Pick<AnswerFeedback, 'messageId' | 'sessionId'>
type Mutation = <T>(operation: (state: MemorySnapshot) => MemoryResult<T>) => Promise<MemoryResult<T>>
const locate = (state: MemorySnapshot, address: Address) => state.answerFeedback?.find(mark =>
  mark.sessionId === address.sessionId && mark.messageId === address.messageId)
const key = (address: Address) => JSON.stringify([address.sessionId, address.messageId])
const ok = <T>(value: T): MemoryResult<T> => ({ ok: true, value })
const permitted = (state: MemorySnapshot, source: AnswerLearningSource) => {
  const policy = memoryGovernanceOf(state)
  return !policy.temporarySessions.includes(source.ref.sessionId) &&
    !isExcludedMemorySource(policy, source.ref, 'explicit') && !isExcludedMemorySource(policy, source.answerRef, 'explicit')
}

const nativeVersion = (mark: AnswerFeedback) => mark.nativeVersion ?? mark.version
const inScope = (entry: MemoryEntry, source: AnswerLearningSource) => entry.scope.kind === 'personal' ||
  entry.scope.kind === 'session' && entry.scope.key === source.ref.sessionId || sameMemoryScope(entry.scope, source.scope)
function recalledEntries(state: MemorySnapshot, source: AnswerLearningSource): MemoryEntry[] {
  return state.entries.filter(entry => isActiveMemory(entry) && inScope(entry, source) &&
    source.recalled.some(row => row.id === entry.id && row.revision === entry.revision && row.text === entry.text) &&
    !memoryContainsSecret(entry.text) && !entry.source.refs?.some(ref => isExcludedMemorySource(memoryGovernanceOf(state), ref, 'explicit')))
}

/** 原生评分与学习授权分别存放；只有显式操作创建新的整理任务。 */
export class AnswerLearning {
  private readonly jobs = new Map<string, AbortController>()
  private writes: Promise<unknown> = Promise.resolve()
  private work: Promise<void> = Promise.resolve()
  private readonly lifetime = new AbortController()

  constructor(private readonly ctx: Context, private readonly snapshot: () => MemorySnapshot,
    private readonly mutate: Mutation, private readonly sources: MemorySources, private readonly maxChars: number,
    private readonly related: (text: string, active: MemoryEntry[], signal: AbortSignal) => Promise<MemoryEntry[] | null>,
    private readonly extract: (selection: Model, prompt: string, signal: AbortSignal,
      mark: AnswerFeedback) => Promise<MemoryResult<string>>) {}

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const task = this.writes.then(action)
    this.writes = task.catch((error: unknown) => { this.ctx.logger.warn('Atlas answer feedback write failed', error) })
    return task
  }

  /** 等待评分和提炼结束，停止接收新任务。 */
  async close(): Promise<void> {
    this.lifetime.abort()
    for (const controller of this.jobs.values()) controller.abort()
    await this.writes
    await this.work
    await this.writes
  }

  /** 重新核对崩溃前的标记，未完成任务由用户明确重试。 */
  async recover(): Promise<void> {
    for (const mark of this.snapshot().answerFeedback ?? []) {
      const native = await this.ctx.messageFeedback.list({ sessionId: mark.sessionId })
      const version = native.ok ? native.value.items.find(item => item.messageId === mark.messageId)?.version : undefined
      if (version !== nativeVersion(mark)) await this.invalidate(mark, version)
      else if (mark.state === 'working') await this.finish(mark, 'failed')
      else if (mark.rating === 'positive' && mark.state === 'paused') {
        let source: AnswerLearningSource | null
        try { source = await this.sources.answer(mark.sessionId, mark.messageId) }
        catch (error) { this.ctx.logger.warn('Atlas answer source unavailable during recovery', error); continue }
        if (source && !permitted(this.snapshot(), source)) await this.finish(mark, 'excluded', 'paused')
      }
    }
  }

  /** 通用反馈入口的修改也会使旧授权失效。
   * @param address 权威会话与回答。
   * @param version 最新的原生反馈版本，撤销时为空。
   */
  invalidate(address: Address, version?: string): Promise<void> {
    const old = locate(this.snapshot(), address)
    if (!old || nativeVersion(old) === version) return Promise.resolve()
    this.jobs.get(key(address))?.abort()
    return this.serialize(async () => {
      if (locate(this.snapshot(), address)?.version !== old.version) return
      await this.mutate((state) => {
        const row = locate(state, address)
        if (row?.version === old.version) {
          withdrawAnswerCandidates(state, row)
          state.answerFeedback = state.answerFeedback?.filter(item => item !== row)
        }
        return ok(true)
      })
    })
  }

  /** 保存用户明确选择并安排可取消的后台提炼。
   * @param request 用户已观察的版本与所选操作。
   * @param selection 已配置的学习模型。
   * @returns 评分和学习标记的落盘结果。
   */
  mark(request: AnswerFeedbackRequest, selection: Model): Promise<MemoryResult<boolean>> {
    return this.serialize(async (): Promise<MemoryResult<boolean>> => {
      if (this.lifetime.signal.aborted) return { ok: false, code: 'cancelled' }
      const old = locate(this.snapshot(), request)
      if ((old?.version ?? null) !== request.ifVersion) return { ok: false, code: 'conflict' }
      const { sessionId, messageId } = request
      if (memoryGovernanceOf(this.snapshot()).temporarySessions.includes(sessionId)) return { ok: false, code: 'temporary' }
      const native = await this.ctx.messageFeedback.list({ sessionId })
      if (!native.ok) return { ok: false, code: 'not-found' }
      const item = native.value.items.find(value => value.messageId === messageId)
      if (old && nativeVersion(old) !== item?.version) return { ok: false, code: 'conflict' }
      if (request.recallVersion !== undefined && request.recallId === undefined || request.recallId !== undefined && request.action !== 'negative') return { ok: false, code: 'invalid' }
      if (old && request.action === old.rating && old.wrongRecall?.id === request.recallId) return ok(true)
      const source = request.action === 'negative' ? await this.sources.answer(sessionId, messageId) : null
      const available = source && permitted(this.snapshot(), source) ? recalledEntries(this.snapshot(), source) : []
      const target = available.find(entry => entry.id === request.recallId)
      if (request.recallId !== undefined && (!target ||
        (request.recallVersion !== undefined ? target.version !== request.recallVersion :
          !old?.recalled?.some(link => link.id === target.id && link.version === target.version)))) {
        return { ok: false, code: 'conflict' }
      }
      if (request.action === 'retry') {
        const pending = old?.state === 'ready' && old.entries.some(link => link.created && this.snapshot().entries.some(entry =>
          entry.id === link.id && entry.version === link.version && entry.enabled && entry.status === 'candidate' && entry.kind !== 'method'))
        if (old?.rating !== 'positive' || !pending && !['failed', 'paused', 'unconfigured'].includes(old.state)) {
          return { ok: false, code: 'conflict' }
        }
      }
      const rating = request.action === 'retry' ? 'positive' : request.action
      const address = { sessionId, messageId }
      let version: string | undefined
      if (rating === 'clear') {
        if (!old || !item) return { ok: false, code: 'not-found' }
        const deletion = await this.ctx.messageFeedback.delete({ ...address, ifVersion: item.version })
        if (!deletion.ok) return { ok: false, code: 'conflict' }
      } else {
        const vote = await this.ctx.messageFeedback.put({ ...address, rating, ifVersion: item?.version ?? null,
          ...(item?.rating === rating && item.note !== undefined ? { note: item.note } : {}),
          ...(item?.rating === rating && item.category !== undefined ? { category: item.category } : {}) })
        if (!vote.ok) return { ok: false, code: vote.error.code === 'version-conflict' ? 'conflict' : 'not-found' }
        version = vote.value.version
      }
      this.jobs.get(key(request))?.abort()
      const row: AnswerFeedback | null = rating === 'clear' || !version ? null : {
        ...address, version: old && nativeVersion(old) === version ? randomUUID() : version, nativeVersion: version, rating,
        ...(rating === 'negative' ? { recalled: available.map(({ id, revision, version: token }) => ({ id, revision, version: token })) } : {}),
        ...(source && target ? { wrongRecall: { id: target.id, queryHash: answerQueryHash(source.text) } } : {}),
        state: rating === 'negative' ? 'excluded' : 'working', entries: [] }
      const saved = await this.mutate((state) => {
        if (target && (!source || !permitted(state, source) ||
          !recalledEntries(state, source).some(entry => entry.id === target.id && entry.version === target.version))) {
          return { ok: false, code: 'conflict' }
        }
        const previous = locate(state, request)
        if (previous && request.action === 'retry' && row) row.entries = previous.entries
        else if (previous) withdrawAnswerCandidates(state, previous)
        state.answerFeedback = (state.answerFeedback ?? []).filter(mark => mark !== previous)
        if (row) state.answerFeedback.push(row)
        return ok(true)
      })
      if (saved.ok && row?.rating === 'positive') {
        const controller = new AbortController()
        const id = key(row)
        this.jobs.set(id, controller)
        const signal = AbortSignal.any([controller.signal, this.lifetime.signal])
        const revision = memoryGovernanceOf(this.snapshot()).policyRevision
        this.work = this.work.then(async () => {
          try { if (!signal.aborted) await this.run(row, selection, revision, signal) }
          catch (error) {
            this.ctx.logger.warn('Atlas answer learning failed', error)
            if (!signal.aborted) await this.finish(row, 'failed')
          } finally { if (this.jobs.get(id) === controller) this.jobs.delete(id) }
        }).catch((error: unknown) => { this.ctx.logger.warn('Atlas answer learning settlement failed', error) })
      }
      return saved
    })
  }

  private finish(mark: AnswerFeedback, status: AnswerFeedback['state'], expected: AnswerFeedback['state'] = 'working'): Promise<MemoryResult<boolean>> {
    return this.mutate((state) => {
      const row = locate(state, mark)
      if (row?.version !== mark.version || row.state !== expected) return { ok: false, code: 'cancelled' }
      row.state = status
      return ok(true)
    })
  }

  private async run(mark: AnswerFeedback, model: Model, revision: number, signal: AbortSignal): Promise<void> {
    const source = await this.sources.answer(mark.sessionId, mark.messageId)
    const snapshot = this.snapshot()
    if (!source || !permitted(snapshot, source)) { await this.finish(mark, 'excluded'); return }
    if (memoryGovernanceOf(snapshot).policyRevision !== revision) { await this.finish(mark, 'paused'); return }
    if (memoryContainsSecret(source.answer) || memoryContainsSecret(source.text)) { await this.finish(mark, 'excluded'); return }
    const own = answerStatements(source.text)
    const recalled = recalledEntries(snapshot, source)
    const statements = [...new Set([...own, ...recalled.map(entry => entry.text)])]
    if (!source.answer.trim() || !statements.length) { await this.finish(mark, 'empty'); return }
    if (!model.model || !model.provider) { await this.finish(mark, 'unconfigured'); return }
    const guidance = activeLearningGuidance(memoryGovernanceOf(snapshot))
    const prompt = answerLearningPrompt(source.answer, statements, guidance)
    if (prompt.length > this.maxChars) { await this.finish(mark, 'failed'); return }
    if (signal.aborted) return
    const output = await this.extract(model, prompt, signal, mark)
    signal.throwIfAborted()
    if (!permitted(this.snapshot(), source)) { await this.finish(mark, 'excluded'); return }
    if (memoryGovernanceOf(this.snapshot()).policyRevision !== revision) { await this.finish(mark, 'paused'); return }
    if (!output.ok) { await this.finish(mark, 'failed'); return }
    const points = readAnswerLearning(output.value, statements, source.answer, source.text)
    const active = snapshot.entries.filter(entry => isActiveMemory(entry) && inScope(entry, source))
    const confirmed = new Set(active.map(memoryPointKey))
    const eligible = points.filter(point => point.kind !== 'method' && own.includes(point.text) &&
      !confirmed.has(memoryPointKey({ ...point, scope: source.scope })))
    const originals = new Map(active.map(entry => [entry.id, entry.version]))
    const approved = new Set<string>()
    const compared = new Set<string>()
    if (guidance === '' && eligible.length) {
      try {
        const review = answerReviewPrompt(source.text, source.answer, eligible.map(point => point.text))
        if (review.length <= this.maxChars) {
          const verdict = await this.extract(model, review, signal, mark)
          signal.throwIfAborted()
          if (verdict.ok) {
            for (const text of reviewedAnswerPoints(verdict.value, eligible)) {
              const others = active.filter(entry => entry.text !== text)
              const nearby = others.length ? await this.related(text, others, signal) : []
              if (nearby === null) continue
              if (!nearby.length) { approved.add(text); continue }
              const notes = nearby.map(entry => entry.text)
              if (!hasDistinctSchedule(text, notes) || nearby.some(entry => memoryContainsSecret(entry.text) ||
                entry.source.refs?.some(ref => isExcludedMemorySource(memoryGovernanceOf(snapshot), ref, 'explicit')))) continue
              const independent = await agreedSchedules(text, notes, async (comparison) => {
                signal.throwIfAborted()
                const live = this.snapshot()
                if (!permitted(live, source) || live.revision !== snapshot.revision || comparison.length > this.maxChars) return null
                const result = await this.extract(model, comparison, signal, mark)
                return result.ok ? result.value : null
              })
              if (independent) { approved.add(text); compared.add(text) }
            }
          }
        }
      } catch (error) {
        signal.throwIfAborted()
        approved.clear()
        this.ctx.logger.warn('Atlas answer review unavailable', error)
      }
    }
    await this.serialize(async () => {
      const current = await this.ctx.messageFeedback.list({ sessionId: mark.sessionId })
      if (!current.ok || !current.value.items.some(item => item.messageId === mark.messageId &&
        item.rating === 'positive' && item.version === nativeVersion(mark))) return
      await this.mutate((state) => {
        const row = locate(state, mark)
        if (signal.aborted || row?.version !== mark.version || row.state !== 'working') return { ok: false, code: 'cancelled' }
        if (!permitted(state, source)) { row.state = 'excluded'; return ok(true) }
        if (memoryGovernanceOf(state).policyRevision !== revision) { row.state = 'paused'; return ok(true) }
        const stable = !state.entries.some(entry => inScope(entry, source) && isActiveMemory(entry) &&
          originals.get(entry.id) !== entry.version)
        for (const point of points) {
          const adopted = stable && approved.has(point.text) && (!compared.has(point.text) || state.revision === snapshot.revision)
          const fromAnswer = !own.includes(point.text) && point.kind === 'method' && source.answer.includes(point.text)
          const suggestions = point.entities.map((entity, index) => ({ ...entity, key: String(index),
            sourceId: fromAnswer ? source.answerRef.id : source.ref.id }))
          const key = memoryPointKey({ ...point, scope: source.scope })
          const cited = recalled.find(entry => entry.kind === point.kind && entry.text === point.text &&
            (!own.includes(point.text) || sameMemoryScope(entry.scope, source.scope)))
          const existing = cited ? state.entries.find(entry => entry.id === cited.id && entry.version === cited.version
            && isActiveMemory(entry))
            : state.entries.find(entry => isActiveMemory(entry) && memoryPointKey(entry) === key) ??
              state.entries.find(entry => entry.enabled && entry.status === 'candidate' && memoryPointKey(entry) === key)
          if (existing) {
            const previous = row.entries.find(link => link.id === existing.id)
            if (previous) {
              if (previous.created && previous.version === existing.version) {
                const linked = applyMemoryEntitySuggestions(state, existing, suggestions,
                  suggestedEntitySelections(suggestions, state.entities, existing.scope)
                    .filter(selection => selection.entityId === undefined || !existing.entities.includes(selection.entityId)))
                if (!linked.ok) return linked
                if (existing.title !== point.title || linked.value) {
                  existing.version = randomUUID(); existing.updatedAt = Date.now(); previous.version = existing.version
                }
                existing.title = point.title
              }
              if (adopted && previous.created && previous.version === existing.version && existing.status === 'candidate' &&
                existing.enabled && existing.kind === point.kind && existing.kind !== 'method') {
                existing.status = 'confirmed'
                existing.version = randomUUID()
                existing.updatedAt = Date.now()
                previous.version = existing.version
                previous.autoAdopted = true
              }
              continue
            }
            const supportsAuto = adopted && state.answerFeedback?.some(other =>
              other.entries.some(link => link.id === existing.id && link.version === existing.version && link.autoAdopted))
            row.entries.push({ id: existing.id, version: existing.version, revision: existing.revision, created: false,
              ...(supportsAuto ? { autoAdopted: true } : {}) })
            continue
          }
          if (cited || (!own.includes(point.text) && !fromAnswer)) continue
          if (state.entries.some(entry => inScope(entry, source) && entry.text === point.text &&
            (!entry.enabled || entry.status === 'withdrawn') && entry.feedbackWithdrawalVersion !== entry.version)) continue
          const now = Date.now()
          const entry: MemoryEntry = { id: randomUUID() as AtlasMemoryId, kind: point.kind, scope: source.scope, text: point.text,
            ...(point.factType === undefined ? {} : { factType: point.factType }),
            title: point.title, status: adopted ? 'confirmed' : 'candidate', enabled: true, revision: 1, version: randomUUID(), history: [],
            source: { sessionId: mark.sessionId, messageId: fromAnswer ? mark.messageId : source.ref.messageId, text: point.text,
              label: fromAnswer ? 'Marked answer' : 'User message', refs: fromAnswer ? [source.ref, source.answerRef] : [source.ref] },
            entities: [], validations: [], reusedSessions: [], createdAt: now, updatedAt: now }
          state.entries.push(entry)
          const linked = applyMemoryEntitySuggestions(state, entry, suggestions,
            suggestedEntitySelections(suggestions, state.entities, entry.scope))
          if (!linked.ok) return linked
          row.entries.push({ id: entry.id, version: entry.version, revision: entry.revision, created: true,
            ...(adopted ? { autoAdopted: true } : {}) })
        }
        row.state = row.entries.length ? 'ready' : 'empty'
        return ok(true)
      })
    })
  }
}
