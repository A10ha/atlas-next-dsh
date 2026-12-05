/** 治理事务覆盖许可变化、来源失效和可恢复批次，不依赖模型输出。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { MemoryGovernanceManager, initialMemoryGovernance, memoryGovernanceOf, sameMemoryScope } from '../src/governance.ts'
import { memorySourceVersion } from '../src/sources.ts'
import { isActiveMemory } from '../src/entry-state.ts'
import type { ResolvedMemorySource } from '../src/sources.ts'
import type { AtlasLearningBatchId, AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemoryProposalId, AtlasMemorySourceId,
  MemoryEntry, MemoryFreezeRequest, MemoryProposalDraft, MemoryResult, MemorySnapshot } from '../src/types.ts'

const sid = SessionId('owner')
const batchId = (value = 'batch'): AtlasLearningBatchId => brandString<AtlasLearningBatchId>(value)
const mid = brandString<MessageId>('message')
function fixture() {
  const governance = initialMemoryGovernance()
  governance.learning = { mode: 'review', paused: false, conversations: true, materials: true, model: { kind: 'current' } }
  governance.conversationsSince = 1; governance.materialsSince = 1
  const state: MemorySnapshot = { revision: 0, entries: [], entities: [], relations: [], governance,
    controls: { capture: true, recall: true, sessions: {} } }
  const source: ResolvedMemorySource = { title: '本人来源', text: '晨星计划周五进行评审。', scope: { kind: 'personal' }, at: 2,
    ref: { kind: 'conversation', id: brandString<AtlasMemorySourceId>('source'), version: 'sv1', sessionId: sid, messageId: mid,
      seq: SessionSeq(3) } }
  const flags = { unavailable: false, throws: false, materialAllowed: true, materialCurrent: true, mutate: () => {} }
  const limits = { maxSources: 4, maxSourceChars: 256, maxBatchChars: 1024 }
  let related: { id: AtlasMemoryId; version: string }[] = []
  const manager = new MemoryGovernanceManager({ snapshot: () => structuredClone(state),
    mutate: async <T>(operation: (next: MemorySnapshot) => MemoryResult<T>): Promise<MemoryResult<T>> => {
      flags.mutate()
      const next = structuredClone(state); const result = operation(next)
      if (result.ok) Object.assign(state, next)
      return structuredClone(result)
    }, sources: { conversation: async () => {
      if (flags.throws) throw new Error('controlled source unavailable')
      return flags.unavailable ? null : structuredClone(source)
    }, pending: async (_id, request) => request.accept(source.text, source.ref) ? [mid] : [] },
    durable: async () => true, related: async () => related,
    limits })
  const materialId = brandString<AtlasMemoryMaterialId>('material')
  const resolver = { read: async () => {
    if (flags.throws) throw new Error('controlled material unavailable')
    return flags.unavailable ? null : { id: materialId, version: 'mv1', title: source.title, text: source.text,
      scope: source.scope, updatedAt: source.at, allowed: flags.materialAllowed }
  }, current: () => flags.materialCurrent }
  const release = manager.registerMaterialResolver(resolver)
  const freeze = (extra: Partial<MemoryFreezeRequest> = {}) => manager.freeze({ id: batchId(), ifPolicyRevision: 0,
    conversation: { sessionId: sid, messageIds: [mid] }, ...extra })
  const draft = (): MemoryProposalDraft => ({ id: brandString<AtlasMemoryProposalId>('proposal'), change: 'create', kind: 'fact',
    title: '晨星评审', text: '晨星计划周五评审', scope: source.scope, citations: [{ sourceId: source.ref.id, quote: source.text }],
    reason: '明确安排' })
  const addEntry = (value = 'knowledge'): MemoryEntry => {
    const entry: MemoryEntry = { id: brandString<AtlasMemoryId>(value), title: '晨星计划', text: '晨星计划周五评审', kind: 'fact',
      scope: { kind: 'personal' }, source: { label: '旧来源', text: '旧引用' }, revision: 1, version: 'v1', status: 'confirmed',
      enabled: true, entities: [], history: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
    state.entries.push(entry); return entry
  }
  return { state, source, flags, limits, manager, freeze, draft, addEntry, materialId, resolver, release,
    related: (values: typeof related) => { related = values } }
}
function value<T>(result: MemoryResult<T>): T {
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(result.code)
  return result.value
}

it('interprets absent governance without mutation and compares all exact scopes', () => {
  const { state } = fixture(); delete state.governance
  expect(memoryGovernanceOf(state).learning.mode).toBe('manual'); expect(state.governance).toBeUndefined()
  for (const [left, right, same] of [
    [{ kind: 'personal' }, { kind: 'project', key: '/a' }, false],
    [{ kind: 'project', key: '/a' }, { kind: 'project', key: '/a' }, true],
    [{ kind: 'project', key: '/a' }, { kind: 'project', key: '/b' }, false],
    [{ kind: 'project', key: '/a' }, { kind: 'personal' }, false],
  ] as const) expect(sameMemoryScope(left, right)).toBe(same)
})

it('keeps the current standard before a scheduled replacement and rejects an overlapping approval', async () => {
  const f = fixture()
  f.source.text = '发布规范从约定日期起切换到第二版。'
  const old = f.addEntry()
  old.text = '发布规范沿用第一版。'
  old.validFrom = 1
  const next = Date.now() + 24 * 60 * 60 * 1000
  const end = next + 24 * 60 * 60 * 1000
  old.validUntil = end
  f.related([{ id: old.id, version: old.version }])
  value(await f.freeze())
  const proposal = { ...f.draft(), change: 'revise' as const, targetId: old.id, ifVersion: old.version,
    text: '发布规范沿用第二版。', effectiveDate: null }
  const concurrent = { ...proposal, id: brandString<AtlasMemoryProposalId>('concurrent') }
  value(await f.manager.submit({ batchId: batchId(), proposals: [proposal, concurrent] }))
  const request = { id: proposal.id, ifPolicyRevision: 0, action: 'accept' as const }
  expect(await f.manager.review({ ...request, effectiveFrom: 1 })).toEqual({ ok: false, code: 'invalid' })
  expect(await f.manager.review({ ...request, effectiveFrom: end })).toEqual({ ok: false, code: 'invalid' })
  expect(await f.manager.review({ ...request, effectiveFrom: next, revision: { title: proposal.title, text: proposal.text,
    scope: { kind: 'project', key: '/other' } } })).toEqual({ ok: false, code: 'invalid' })
  const accepted = value(await f.manager.review({ ...request, effectiveFrom: next }))
  expect(await f.manager.review({ ...request, id: concurrent.id, effectiveFrom: next + 1 })).toEqual({ ok: false, code: 'conflict' })
  expect(f.state.entries).toHaveLength(2)
  const activeAt = (at: number) => f.state.entries.filter(entry => isActiveMemory(entry, at)).map(entry => entry.id)
  expect(activeAt(Date.now())).toEqual([old.id])
  expect(activeAt(next - 1)).toEqual([old.id])
  expect(activeAt(next)).toEqual([accepted.resultId])
  expect(activeAt(end)).toEqual([])
})

it('owns resolver registration and lets a released resolver be replaced safely', () => {
  const { manager, resolver, release } = fixture()
  expect(() => manager.registerMaterialResolver(resolver)).toThrow('already registered')
  release(); const again = manager.registerMaterialResolver(resolver); release(); again()
  const verifier = { read: async () => null, isCurrent: () => false }
  const off = manager.registerAdmissionVerifier(verifier)
  expect(() => manager.registerAdmissionVerifier(verifier)).toThrow('already registered')
  off(); const off2 = manager.registerAdmissionVerifier(verifier); off(); off2()
})

it('validates policy edits and pauses only outstanding work', async () => {
  const { manager, freeze, draft, state } = fixture()
  value(await freeze()); value(await manager.submit({ batchId: batchId(), proposals: [draft()] }))
  expect(await manager.settings({ ifPolicyRevision: 99, value: state.governance!.learning })).toEqual({ ok: false, code: 'conflict' })
  const invalid = { ...state.governance!.learning, model: { kind: 'specific' as const, provider: '', model: '' } }
  expect(await manager.settings({ ifPolicyRevision: 0, value: invalid })).toEqual({ ok: false, code: 'invalid' })
  const review = structuredClone(state.governance!.batches[0]!); review.id = batchId('running'); review.status = 'running'
  state.governance!.batches.push(review)
  value(await manager.settings({ ifPolicyRevision: 0, value: { ...state.governance!.learning, paused: true } }))
  expect(state.governance!.batches.map(batch => batch.status)).toEqual(['review', 'paused'])
  expect(state.governance!.proposals[0]?.status).toBe('stale')
  value(await manager.settings({ ifPolicyRevision: 1, value: { ...state.governance!.learning, paused: false } }))
  expect(state.governance!.conversationsSince).toBeGreaterThan(1)
})

it('keeps temporary-session changes idempotent and excludes the completed private prefix', async () => {
  const { manager, freeze, draft, state } = fixture()
  value(await freeze()); value(await manager.submit({ batchId: batchId(), proposals: [draft()] }))
  state.governance!.batches[0]!.status = 'running'
  expect(await manager.temporary({ sessionId: SessionId(''), temporary: true, ifPolicyRevision: 0 })).toEqual({ ok: false, code: 'invalid' })
  expect(await manager.temporary({ sessionId: sid, temporary: true, ifPolicyRevision: 9 })).toEqual({ ok: false, code: 'conflict' })
  value(await manager.temporary({ sessionId: sid, temporary: false, ifPolicyRevision: 0 }))
  expect(state.governance!.policyRevision).toBe(0)
  value(await manager.temporary({ sessionId: sid, temporary: true, ifPolicyRevision: 0 }))
  expect(state.governance!.batches[0]?.status).toBe('paused'); expect(state.governance!.proposals[0]?.status).toBe('stale')
  delete state.governance!.conversationExclusions
  value(await manager.temporary({ sessionId: sid, temporary: false, throughSeq: 5, ifPolicyRevision: 1 }))
  value(await manager.temporary({ sessionId: sid, temporary: true, ifPolicyRevision: 2 }))
  value(await manager.temporary({ sessionId: sid, temporary: false, throughSeq: 3, ifPolicyRevision: 3 }))
  expect(state.governance!.conversationExclusions).toEqual([{ sessionId: sid, throughSeq: 5 }])
})

it('rejects disabled, revoked, missing, stale and invalid freeze sources before commit', async () => {
  for (const mode of ['capture', 'policy', 'conversation', 'session', 'temporary', 'missing', 'time', 'throws', 'empty', 'long', 'secret',
    'source-count', 'batch-size', 'material-disabled', 'material-missing', 'material-denied', 'material-version', 'material-time', 'no-sources'] as const) {
    const f = fixture(); let extra: Partial<MemoryFreezeRequest> = {}
    if (mode === 'capture') f.state.controls.capture = false
    if (mode === 'policy') f.state.governance!.learning.paused = true
    if (mode === 'conversation') f.state.governance!.learning.conversations = false
    if (mode === 'session') f.state.controls.sessions[sid] = { capture: false, recall: true }
    if (mode === 'temporary') f.state.governance!.temporarySessions.push(sid)
    if (mode === 'missing' || mode === 'material-missing') f.flags.unavailable = true
    if (mode === 'time' || mode === 'material-time') f.source.at = 1
    if (mode === 'throws') f.flags.throws = true
    if (mode === 'empty') f.source.text = ' '
    if (mode === 'long') f.source.text = '字'.repeat(257)
    if (mode === 'secret') f.source.text = 'password=synthetic-secret-123456'
    if (mode === 'source-count') f.limits.maxSources = 0
    if (mode === 'batch-size') f.limits.maxBatchChars = 1
    if (mode.startsWith('material')) extra = { conversation: undefined, materials: [{ id: f.materialId, ifVersion: 'mv1' }] }
    if (mode === 'material-disabled') f.state.governance!.learning.materials = false
    if (mode === 'material-denied') f.flags.materialAllowed = false
    if (mode === 'material-version') extra.materials![0]!.ifVersion = 'stale'
    if (mode === 'no-sources') extra = { conversation: undefined }
    expect((await f.freeze(extra)).ok, mode).toBe(false)
    expect(f.state.governance!.batches, mode).toEqual([])
  }
})

it('rechecks policy, capture, source identity and exclusions after asynchronous source reads', async () => {
  for (const mode of ['policy', 'capture', 'session', 'excluded', 'material-current', 'existing-conflict'] as const) {
    const f = fixture()
    const extra: Partial<MemoryFreezeRequest> = mode === 'material-current' ? { conversation: undefined,
      materials: [{ id: f.materialId, ifVersion: 'mv1' }] } : {}
    if (mode === 'existing-conflict') value(await f.freeze())
    f.flags.mutate = () => {
      if (mode === 'policy') f.state.governance!.policyRevision++
      if (mode === 'capture') f.state.controls.capture = false
      if (mode === 'session') f.state.controls.sessions[sid] = { capture: false, recall: true }
      if (mode === 'excluded') f.state.governance!.exclusions.push({ sourceId: f.source.ref.id, version: f.source.ref.version, at: 1 })
      if (mode === 'material-current') f.flags.materialCurrent = false
      if (mode === 'existing-conflict') f.source.ref.id = brandString<AtlasMemorySourceId>('different')
    }
    if (mode === 'existing-conflict') f.source.ref.id = brandString<AtlasMemorySourceId>('different')
    expect((await f.freeze(extra)).ok, mode).toBe(false)
  }
})

it('bounds related full evidence, preserves repeat identity and advances only captured cursors', async () => {
  const f = fixture(); const entry = f.addEntry(); const gone = f.addEntry('gone'); gone.status = 'forgotten'
  const foreign = f.addEntry('foreign'); foreign.scope = { kind: 'project', key: '/foreign' }
  f.related([{ id: brandString<AtlasMemoryId>('missing'), version: 'v1' }, { id: gone.id, version: gone.version },
    { id: foreign.id, version: foreign.version }, { id: entry.id, version: entry.version }])
  const first = value(await f.freeze()); expect(first.related.map(value => value.id)).toEqual([entry.id])
  if (f.source.ref.kind !== 'conversation') throw new Error('验收需要对话来源')
  f.source.ref = { ...f.source.ref, seq: SessionSeq(4) }
  expect((await f.freeze()).ok).toBe(false)
  f.source.ref = { ...f.source.ref, seq: SessionSeq(3) }
  expect(value(await f.freeze()).batch.id).toBe(first.batch.id)
  delete f.state.governance!.conversationCursors
  value(await f.freeze({ id: batchId('second') }))
  expect(f.state.governance!.conversationCursors).toEqual([{ sessionId: sid, lastCapturedSeq: 3 }])
  f.limits.maxBatchChars = f.source.text.length
  expect(value(await f.freeze({ id: batchId('third') })).related).toEqual([])
})

it('publishes batch state without promoting knowledge and rejects stale running work', async () => {
  const f = fixture()
  expect(await f.manager.setBatchState({ id: batchId(), status: 'running' })).toEqual({ ok: false, code: 'not-found' })
  value(await f.freeze())
  value(await f.manager.setBatchState({ id: batchId(), status: 'failed', error: 'x'.repeat(3000), sessionId: sid }))
  expect(f.state.governance!.batches[0]?.error).toHaveLength(2000)
  value(await f.manager.setBatchState({ id: batchId(), status: 'review' }))
  expect(f.state.governance!.batches[0]?.error).toBeUndefined()
  value(await f.manager.setBatchState({ id: batchId(), status: 'completed' }))
  value(await f.manager.setBatchState({ id: batchId(), status: 'running' }))
  f.state.governance!.exclusionRevision++
  expect(await f.manager.setBatchState({ id: batchId(), status: 'running' })).toEqual({ ok: false, code: 'policy-changed' })
  expect(f.state.entries).toEqual([])
})

it('validates pending conversation acceptance and excludes already forgotten prefixes', async () => {
  const f = fixture()
  expect(await f.manager.pendingConversationSources(sid, 20)).toEqual([mid])
  for (const text of ['', 'x'.repeat(257), 'API_KEY=synthetic-secret-1234']) {
    f.source.text = text; expect(await f.manager.pendingConversationSources(sid, 20)).toEqual([])
  }
  f.source.text = '晨星计划周五评审'
  f.state.governance!.conversationExclusions = [{ sessionId: sid, throughSeq: 3 }]
  expect(await f.manager.pendingConversationSources(sid, 20)).toEqual([])
  f.state.governance!.learning.mode = 'manual'
  expect(await f.manager.pendingConversationSources(sid, 20)).toEqual([])
})

it('rejects malformed, absent and changed proposal submissions while accepting empty completed batches', async () => {
  const f = fixture()
  const draft = f.draft(); draft.title = ''
  expect(await f.manager.submit({ batchId: batchId(), proposals: [draft] })).toEqual({ ok: false, code: 'invalid' })
  expect(await f.manager.submit({ batchId: batchId(), proposals: [] })).toEqual({ ok: false, code: 'not-found' })
  value(await f.freeze())
  expect(value(await f.manager.submit({ batchId: batchId(), proposals: [] }))).toEqual([])
  expect(f.state.governance!.batches[0]?.status).toBe('completed')
  const missing = f.draft(); missing.id = brandString<AtlasMemoryProposalId>('new')
  f.flags.unavailable = true
  expect(await f.manager.submit({ batchId: batchId(), proposals: [missing] })).toEqual({ ok: false, code: 'source-unavailable' })
  f.flags.unavailable = false; f.source.ref.version = 'changed'
  expect(await f.manager.submit({ batchId: batchId(), proposals: [missing] })).toEqual({ ok: false, code: 'source-unavailable' })
  expect(memorySourceVersion('a')).not.toBe(memorySourceVersion('b'))
})
