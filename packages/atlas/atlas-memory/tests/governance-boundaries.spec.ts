/** 提案审核与准入通过公开事务能力验证，来源服务是可控的受信测试提供者。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { MemoryGovernanceManager, initialMemoryGovernance } from '../src/governance.ts'
import { memorySourceId, memorySourceVersion } from '../src/sources.ts'
import { snapshotSchema } from '../src/schema.ts'
import type { ResolvedMemorySource } from '../src/sources.ts'
import type { AtlasLearningBatchId, AtlasMemoryDecisionId, AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemoryProposalId,
  MemoryAdmissionDecision, MemoryEntry, MemoryGovernance, MemoryProposalDraft, MemoryResult, MemorySnapshot } from '../src/types.ts'

function value<T>(result: MemoryResult<T>): T {
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(result.code)
  return result.value
}
function saved<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a saved fixture record')
  return value
}
function fixture() {
  const governance = initialMemoryGovernance()
  Object.assign(governance, { learning: { mode: 'automatic', paused: false, conversations: true, materials: true,
    model: { kind: 'current' } }, conversationsSince: 1, materialsSince: 1 })
  const state: MemorySnapshot & { governance: MemoryGovernance } = { revision: 0, entries: [], entities: [], relations: [], governance,
    controls: { recall: true, capture: true, sessions: {} } }
  const sessionId = SessionId('source-owner'); const messageId = brandString<MessageId>('source-message')
  const source: ResolvedMemorySource = { title: '任务安排', text: '雪松计划由秦岚负责周六评审。', at: 2, scope: { kind: 'personal' },
    ref: { kind: 'conversation', id: memorySourceId('conversation', messageId), version: memorySourceVersion('source'),
      sessionId, messageId, seq: SessionSeq(3) } }
  const materialId = brandString<AtlasMemoryMaterialId>('material')
  const flags = { available: true, current: true, durable: true, decisionCurrent: true, sourceThrows: false, allowed: true,
    beforeCommit: (): void => {}, beforeRead: async (): Promise<void> => {} }
  let decision: MemoryAdmissionDecision | null = null
  const manager = new MemoryGovernanceManager({ snapshot: () => structuredClone(state),
    mutate: async <T>(operation: (next: MemorySnapshot) => MemoryResult<T>): Promise<MemoryResult<T>> => {
      flags.beforeCommit(); const draft = structuredClone(state); const result = operation(draft)
      if (result.ok) Object.assign(state, draft)
      return structuredClone(result)
    }, durable: async () => flags.durable, related: async () => state.entries.map(({ id, version }) => ({ id, version })),
    sources: { pending: async () => [], conversation: async () => {
      await flags.beforeRead()
      if (flags.sourceThrows) throw new Error('Controlled source read failure')
      return flags.available ? structuredClone(source) : null
    } }, limits: { maxSources: 4, maxSourceChars: 1000, maxBatchChars: 4000 } })
  const releaseMaterial = manager.registerMaterialResolver({ current: () => flags.current, read: async () => {
    await flags.beforeRead()
    if (flags.sourceThrows) throw new Error('Controlled material read failure')
    return flags.available ? { id: materialId, version: 'material-v1', title: source.title, text: source.text,
      scope: source.scope, allowed: flags.allowed, updatedAt: 2 } : null
  } })
  const releaseVerifier = manager.registerAdmissionVerifier({ read: async () => structuredClone(decision),
    isCurrent: () => flags.decisionCurrent })
  let sequence = 0
  const prepare = async (change: Partial<MemoryProposalDraft> = {}, material = false) => {
    sequence++
    const batchId = brandString<AtlasLearningBatchId>(`batch-${sequence}`)
    const frozen = value(await manager.freeze({ id: batchId, ifPolicyRevision: governance.policyRevision,
      ...material ? { materials: [{ id: materialId, ifVersion: 'material-v1' }] } :
        { conversation: { sessionId, messageIds: [messageId] } } }))
    const ref = frozen.sources[0]?.ref
    if (ref === undefined) throw new Error('Expected one frozen source')
    const draft: MemoryProposalDraft = { id: brandString<AtlasMemoryProposalId>(`proposal-${sequence}`), change: 'create',
      kind: 'fact', title: '负责人', text: source.text, reason: '本人明确安排', scope: source.scope,
      citations: [{ sourceId: ref.id, quote: source.text }], ...change }
    value(await manager.submit({ batchId, proposals: [draft] }))
    return draft
  }
  const audit = (id: AtlasMemoryProposalId): MemoryAdmissionDecision => ({ id: brandString<AtlasMemoryDecisionId>('decision'),
    proposalId: id, sessionId: SessionId('audit'), policyRevision: governance.policyRevision, model: 'controlled',
    questionVersion: 'v1', minimumProbability: 0.9, value: { choice: 'durable', probability: 0.99 },
    support: { choice: 'supported', probability: 0.99 }, relation: { choice: 'new', probability: 0.99 },
    scope: { choice: 'same', probability: 0.99 }, impact: { choice: 'ordinary', probability: 0.99 } })
  const admit = (id: AtlasMemoryProposalId) => manager.admit({ id, decisionId: brandString<AtlasMemoryDecisionId>('decision'),
    ifPolicyRevision: governance.policyRevision, ifExclusionRevision: governance.exclusionRevision })
  const review = (id: AtlasMemoryProposalId) => manager.review({ id, ifPolicyRevision: governance.policyRevision, action: 'accept' })
  const addEntry = (text = '旧安排'): MemoryEntry => {
    const entry: MemoryEntry = { id: brandString<AtlasMemoryId>(`knowledge-${state.entries.length + 1}`),
      version: 'knowledge-v1', revision: 1, kind: 'fact',
      title: '旧安排', text, source: { text, label: '旧来源' }, scope: source.scope, enabled: true, status: 'confirmed',
      history: [], entities: [], reusedSessions: [], validations: [], createdAt: 1, updatedAt: 1 }
    state.entries.push(entry); return entry
  }
  return { state, governance, source, sessionId, flags, manager, prepare, audit, admit, review, addEntry,
    decision: (next: MemoryAdmissionDecision | null) => { decision = next }, releaseMaterial, releaseVerifier, materialId }
}

it('rejects every incomplete durable decision dimension without activating knowledge', async () => {
  const cases: ((decision: MemoryAdmissionDecision) => void)[] = [
    (d) => { d.id = brandString<AtlasMemoryDecisionId>('other') }, (d) => { d.proposalId = brandString<AtlasMemoryProposalId>('other') },
    (d) => { d.policyRevision++ }, (d) => { d.questionVersion = '' }, (d) => { d.model = '' },
    (d) => { d.minimumProbability = Number.NaN }, (d) => { d.minimumProbability = 0 }, (d) => { d.minimumProbability = 2 },
    (d) => { d.value.choice = 'temporary' }, (d) => { d.support.choice = 'partial' }, (d) => { d.relation.choice = 'conflict' },
    (d) => { d.scope.choice = 'promotion' }, (d) => { d.impact.choice = 'identity' }, (d) => { d.support.probability = Number.NaN },
    (d) => { d.relation.probability = 0.8 }, (d) => { d.impact.probability = 1.1 },
  ]
  for (const mutate of cases) {
    const f = fixture(); const proposal = await f.prepare(); const decision = f.audit(proposal.id); mutate(decision); f.decision(decision)
    expect(await f.admit(proposal.id)).toEqual({ ok: false, code: 'permission-denied' }); expect(f.state.entries).toEqual([])
  }
  for (const mode of ['missing', 'unregistered', 'not-durable'] as const) {
    const f = fixture(); const proposal = await f.prepare()
    if (mode !== 'missing') f.decision(f.audit(proposal.id))
    if (mode === 'unregistered') f.releaseVerifier()
    if (mode === 'not-durable') f.flags.durable = false
    expect(await f.admit(proposal.id)).toEqual({ ok: false, code: 'permission-denied' })
  }
})

it('rechecks current admission authority and source availability before its atomic commit', async () => {
  for (const mode of ['current', 'capture', 'session', 'manual', 'paused', 'exclusion', 'source', 'policy'] as const) {
    const f = fixture(); const proposal = await f.prepare(); f.decision(f.audit(proposal.id))
    if (mode === 'source') f.flags.available = false
    f.flags.beforeCommit = () => {
      if (mode === 'current') f.flags.decisionCurrent = false
      if (mode === 'capture') f.state.controls.capture = false
      if (mode === 'session') f.state.controls.sessions[f.sessionId] = { recall: true, capture: false }
      if (mode === 'manual') f.state.governance.learning.mode = 'manual'
      if (mode === 'paused') f.state.governance.learning.paused = true
      if (mode === 'exclusion') f.state.governance.exclusionRevision++
      if (mode === 'policy') f.state.governance.policyRevision++
    }
    expect((await f.admit(proposal.id)).ok, mode).toBe(false); expect(f.state.entries).toEqual([])
  }
  const f = fixture(); const proposal = await f.prepare(); f.decision(f.audit(proposal.id))
  expect(value(await f.admit(proposal.id)).status).toBe('accepted')
  expect(f.state.governance.changes[0]?.decisionId).toBe(f.audit(proposal.id).id)
  expect(value(await f.admit(proposal.id)).status).toBe('accepted')
})

it('binds a verified audit to a legacy accepted proposal even when its historical receipt is absent', async () => {
  const f = fixture(); const entry = f.addEntry(); const proposal = await f.prepare()
  const stored = f.state.governance.proposals[0]
  if (stored === undefined) throw new Error('Expected one saved proposal')
  stored.status = 'accepted'; stored.resultId = entry.id; stored.resultRevision = entry.revision
  stored.text = ''; stored.citations = []; stored.entitySuggestions = []; stored.reason = ''
  f.state.governance.changes = []; f.decision(f.audit(proposal.id))
  expect(value(await f.admit(proposal.id)).decisionId).toBe(f.audit(proposal.id).id)
  expect(f.state.governance.changes).toEqual([])
})

it('rejects sensitive kinds, revisions, entity suggestions and orphan proposal scope in automatic admission', async () => {
  for (const mode of ['profile', 'method', 'revise', 'suggestions', 'scope', 'missing-proposal', 'missing-batch'] as const) {
    const f = fixture(); const prior = f.addEntry()
    const proposal = await f.prepare(mode === 'revise' ? { change: 'revise', targetId: prior.id, ifVersion: prior.version } :
      mode === 'profile' || mode === 'method' ? { kind: mode } : {})
    const stored = f.state.governance.proposals[0]
    if (stored === undefined) throw new Error('Expected a pending proposal')
    if (mode === 'suggestions') stored.entitySuggestions = [{ key: 'person', name: '秦岚', type: 'person', aliases: [],
      description: '', sourceId: f.source.ref.id, quote: f.source.text }]
    if (mode === 'scope') stored.scope = { kind: 'project', key: '/different' }
    if (mode === 'missing-proposal') f.state.governance.proposals = []
    if (mode === 'missing-batch') f.state.governance.batches = []
    f.decision(f.audit(proposal.id)); expect(await f.admit(proposal.id)).toEqual({ ok: false, code: 'permission-denied' })
  }
})

it('rejects absent or malformed reviews and stale source acceptance without mutating knowledge', async () => {
  const f = fixture(); const missing = brandString<AtlasMemoryProposalId>('missing')
  expect(await f.review(missing)).toEqual({ ok: false, code: 'not-found' })
  const proposal = await f.prepare()
  expect(await f.manager.review({ id: proposal.id, ifPolicyRevision: -1, action: 'accept' })).toEqual({ ok: false, code: 'invalid' })
  f.flags.available = false
  expect(await f.review(proposal.id)).toEqual({ ok: false, code: 'source-unavailable' })
  expect(f.state.governance.proposals[0]?.status).toBe('stale'); expect(f.state.entries).toEqual([])
  f.flags.available = true; f.state.governance.batches = []
  expect(await f.review(proposal.id)).toEqual({ ok: false, code: 'not-found' })
})

it('scrubs ignored or blocked drafts and cancels matching outstanding source work', async () => {
  const ignored = fixture(); const draft = await ignored.prepare()
  const result = value(await ignored.manager.review({ id: draft.id, ifPolicyRevision: 0, action: 'ignore' }))
  expect(result).toMatchObject({ status: 'ignored', text: '', title: '', citations: [], entitySuggestions: [] })
  const blocked = fixture(); const first = await blocked.prepare(); await blocked.prepare()
  const waiting = blocked.state.governance.batches[1]
  if (waiting === undefined) throw new Error('Expected the second batch')
  waiting.status = 'running'
  value(await blocked.manager.review({ id: first.id, ifPolicyRevision: 0, action: 'block-source' }))
  expect(blocked.state.governance.proposals.map(p => p.status)).toEqual(['ignored', 'stale'])
  expect(blocked.state.governance.batches[1]?.status).toBe('cancelled')
  expect(blocked.state.governance.exclusions).toHaveLength(1)
})

it('keeps concurrent accepting reviews idempotent through the public asynchronous source seam', async () => {
  const f = fixture(); const proposal = await f.prepare()
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  let block = true
  f.flags.beforeRead = async () => { if (block) { block = false; entered.resolve(undefined); await release.promise } }
  const first = f.review(proposal.id)
  try { await entered.promise; value(await f.review(proposal.id)) } finally { release.resolve(undefined) }
  expect(value(await first).status).toBe('accepted'); expect(f.state.entries).toHaveLength(1)
  expect(f.state.governance.changes).toHaveLength(1)
  expect(value(await f.review(proposal.id)).status).toBe('accepted')
})

it('supports and revises exact target versions while bounding accumulated source text', async () => {
  for (const mode of ['support', 'duplicate', 'revise', 'source-too-long', 'stale-version'] as const) {
    const f = fixture(); const prior = f.addEntry(mode === 'duplicate' ? f.source.text : '旧安排')
    if (mode === 'source-too-long') prior.source.text = '旧'.repeat(64000)
    const proposal = await f.prepare(mode === 'duplicate' ? {} : { change: mode === 'revise' ? 'revise' : 'support',
      targetId: prior.id, ifVersion: prior.version })
    if (mode === 'stale-version') {
      const current = f.state.entries.find(entry => entry.id === prior.id)
      if (current === undefined) throw new Error('Expected current target')
      current.version = 'changed'
    }
    const reviewed = await f.review(proposal.id)
    if (mode === 'source-too-long') expect(reviewed).toEqual({ ok: false, code: 'invalid' })
    else if (mode === 'stale-version') expect(reviewed).toEqual({ ok: false, code: 'conflict' })
    else {
      expect(value(reviewed).status).toBe('accepted'); expect(f.state.entries).toHaveLength(1)
      expect(f.state.governance.changes[0]?.action).toBe(mode === 'revise' ? 'revise' : 'support')
      expect(f.state.entries[0]?.revision).toBe(mode === 'revise' ? 2 : 1)
    }
  }
})

it('refuses revocation or a disappearing resolver at both submission and acceptance', async () => {
  for (const mode of ['unregistered', 'throws', 'denied', 'version-current'] as const) {
    const f = fixture(); const proposal = await f.prepare({}, true)
    if (mode === 'unregistered') f.releaseMaterial()
    if (mode === 'throws') f.flags.sourceThrows = true
    if (mode === 'denied') f.flags.allowed = false
    if (mode === 'version-current') f.flags.current = false
    expect(await f.review(proposal.id)).toEqual({ ok: false, code: 'source-unavailable' })
    expect(f.state.entries).toEqual([])
  }
  const f = fixture(); const proposal = await f.prepare({}, true)
  f.flags.beforeCommit = () => { f.flags.current = false }
  expect(await f.manager.submit({ batchId: saved(f.state.governance.batches[0]).id,
    proposals: [{ ...proposal, id: brandString<AtlasMemoryProposalId>('later') }] })).toEqual({ ok: false, code: 'source-unavailable' })
})

it('requires one exact scope per batch and bounds related knowledge by the source limit', async () => {
  const f = fixture(); let read = 0
  f.flags.beforeRead = async () => { if (++read === 2) f.source.scope = { kind: 'project', key: '/other' } }
  if (f.source.ref.kind !== 'conversation') throw new Error('Expected a conversation source')
  expect(await f.manager.freeze({ id: brandString<AtlasLearningBatchId>('mixed'), ifPolicyRevision: 0,
    conversation: { sessionId: f.sessionId, messageIds: [f.source.ref.messageId] },
    materials: [{ id: f.materialId, ifVersion: 'material-v1' }] })).toEqual({ ok: false, code: 'invalid' })
  const limited = fixture()
  for (let index = 0; index < 6; index++) limited.addEntry(`旧安排${index}`)
  if (limited.source.ref.kind !== 'conversation') throw new Error('Expected a conversation source')
  const frozen = value(await limited.manager.freeze({ id: brandString<AtlasLearningBatchId>('bounded'), ifPolicyRevision: 0,
    conversation: { sessionId: limited.sessionId, messageIds: [limited.source.ref.messageId] } }))
  expect(frozen.related).toHaveLength(4)
})

it('rechecks missing records and policy states at the final review transaction', async () => {
  for (const mode of ['proposal', 'batch', 'paused', 'cancelled', 'failed', 'manual', 'revision', 'invalid-project', 'secret'] as const) {
    const f = fixture(); const proposal = await f.prepare()
    if (mode === 'secret') saved(f.state.governance.proposals[0]).text = 'password=synthetic-secret-1234'
    f.flags.beforeCommit = () => {
      if (mode === 'proposal') f.state.governance.proposals = []
      if (mode === 'batch') f.state.governance.batches = []
      if (mode === 'paused' || mode === 'cancelled' || mode === 'failed') saved(f.state.governance.batches[0]).status = mode
      if (mode === 'manual') f.state.governance.learning.mode = 'manual'
      if (mode === 'revision') f.state.governance.policyRevision++
    }
    const result = await f.manager.review({ id: proposal.id, ifPolicyRevision: 0, action: 'accept',
      ...mode === 'invalid-project' ? { revision: { title: '修订', text: '修订安排', scope: { kind: 'project', key: 'relative' } } } : {} })
    expect(result.ok, mode).toBe(false); expect(f.state.entries).toEqual([])
  }
})

it('excludes current and historical source identities without retaining proposal bodies after forgetting', async () => {
  const f = fixture(); const entry = f.addEntry()
  const proposal = await f.prepare({ change: 'support', targetId: entry.id, ifVersion: entry.version })
  const current = f.state.entries.find(value => value.id === entry.id)
  if (current === undefined) throw new Error('Expected the current knowledge')
  current.source = { text: f.source.text, label: '来源', refs: [f.source.ref] }
  current.history = [{ revision: 1, text: '旧安排', source: { text: '旧安排', label: '旧来源', sessionId: f.sessionId }, at: 1 },
    { revision: 1, text: f.source.text, source: { text: f.source.text, label: '重复支撑', refs: [f.source.ref] }, at: 1 },
    { revision: 1, text: '原始消息', source: { text: '原始消息', label: '独立消息', sessionId: f.sessionId,
      messageId: brandString<MessageId>('historical') }, at: 1 }]
  f.manager.forget(f.state, current)
  expect(f.state.governance.proposals.find(value => value.id === proposal.id)).toMatchObject({ status: 'stale', text: '', citations: [] })
  expect(f.state.governance.exclusions).toHaveLength(3)
  expect(f.state.governance.exclusions.some(value => value.sessionId === f.sessionId && value.allVersions)).toBe(true)
})

it('rejects invalid citations and entity suggestions atomically at submission', async () => {
  for (const mode of ['secret', 'source-id', 'quote', 'scope', 'suggestion-count', 'duplicate-key', 'alias-count',
    'suggestion-citation', 'suggestion-name', 'suggestion-secret'] as const) {
    const f = fixture(); const original = await f.prepare(); const batch = saved(f.state.governance.batches[0])
    const draft: MemoryProposalDraft = { ...original, id: brandString<AtlasMemoryProposalId>('new-proposal') }
    const suggestion = { key: 'person', name: '秦岚', type: 'person' as const, aliases: [] as string[], description: '',
      sourceId: f.source.ref.id, quote: f.source.text }
    if (mode === 'secret') draft.text = 'API_KEY=synthetic-secret-1234'
    if (mode === 'source-id') draft.citations = [{ sourceId: memorySourceId('conversation', 'other'), quote: f.source.text }]
    if (mode === 'quote') draft.citations = [{ sourceId: f.source.ref.id, quote: '没有说过的话' }]
    if (mode === 'scope') draft.scope = { kind: 'project', key: '/foreign' }
    if (mode === 'suggestion-count') draft.entitySuggestions = Array.from({ length: 5 }, (_, index) => ({ ...suggestion, key: `p${index}` }))
    if (mode === 'duplicate-key') draft.entitySuggestions = [suggestion, structuredClone(suggestion)]
    if (mode === 'alias-count') draft.entitySuggestions = [{ ...suggestion, aliases: ['一', '二', '三', '四', '五'] }]
    if (mode === 'suggestion-citation') draft.entitySuggestions = [{ ...suggestion, quote: '另一段原文' }]
    if (mode === 'suggestion-name') draft.entitySuggestions = [{ ...suggestion, name: '林白' }]
    if (mode === 'suggestion-secret') draft.entitySuggestions = [{ ...suggestion, description: 'password=synthetic-secret-1234' }]
    const before = structuredClone(f.state)
    expect(await f.manager.submit({ batchId: batch.id, proposals: [draft] }), mode).toEqual({ ok: false, code: 'invalid' })
    expect(f.state).toEqual(before)
  }
})

it('replays matching proposals and rejects identity reuse with another body or batch', async () => {
  const f = fixture(); const first = await f.prepare(); const batch = saved(f.state.governance.batches[0])
  expect(value(await f.manager.submit({ batchId: batch.id, proposals: [first] }))).toHaveLength(1)
  expect(await f.manager.submit({ batchId: batch.id, proposals: [{ ...first, title: '不同标题' }] }))
    .toEqual({ ok: false, code: 'conflict' })
  const second = await f.prepare(); const nextBatch = saved(f.state.governance.batches[1])
  expect(await f.manager.submit({ batchId: nextBatch.id, proposals: [first] })).toEqual({ ok: false, code: 'conflict' })
  const newDraft = { ...first, id: brandString<AtlasMemoryProposalId>('mixed-new') }
  const replayed = value(await f.manager.submit({ batchId: batch.id, proposals: [first, newDraft] }))
  expect(replayed.map(value => value.id)).toEqual([first.id, newDraft.id])
  expect(f.state.governance.proposals.map(value => value.id)).toContain(second.id)
})

it('rejects target revisions that were absent, forgotten or not part of the frozen related knowledge', async () => {
  for (const mode of ['missing', 'forgotten', 'version', 'not-frozen', 'frozen-version'] as const) {
    const f = fixture(); let target: MemoryEntry | undefined
    if (mode !== 'missing' && mode !== 'not-frozen') target = f.addEntry()
    if (mode === 'forgotten' && target !== undefined) target.status = 'forgotten'
    const draft = await f.prepare(); const batch = saved(f.state.governance.batches[0])
    if (mode === 'not-frozen') target = f.addEntry()
    if (mode === 'frozen-version') { target = saved(f.state.entries[0]); target.version = 'target-v2' }
    expect(await f.manager.submit({ batchId: batch.id, proposals: [{ ...draft,
      id: brandString<AtlasMemoryProposalId>('support-new'), change: 'support', targetId: target?.id ?? brandString<AtlasMemoryId>('missing'),
      ifVersion: mode === 'version' ? 'stale' : target?.version ?? 'missing-v1' }] }), mode).toEqual({ ok: false, code: 'conflict' })
  }
})

it('does not merge duplicate evidence past its text limit and reuses already-recorded source references', async () => {
  const overflow = fixture(); const prior = overflow.addEntry(overflow.source.text)
  prior.source.text = '旧'.repeat(64000)
  const draft = await overflow.prepare()
  expect(await overflow.review(draft.id)).toEqual({ ok: false, code: 'invalid' })
  const repeated = fixture(); const target = repeated.addEntry()
  target.source = { text: repeated.source.text, label: '已有依据', refs: [repeated.source.ref] }
  const support = await repeated.prepare({ change: 'support', targetId: target.id, ifVersion: target.version })
  value(await repeated.review(support.id))
  expect(repeated.state.entries[0]?.source.refs).toHaveLength(1)
  expect(repeated.state.entries[0]?.source.text).toBe(repeated.source.text)
})

it('does not pause material-only work when a different conversation becomes temporary', async () => {
  const f = fixture(); await f.prepare({}, true)
  value(await f.manager.temporary({ sessionId: f.sessionId, temporary: true, ifPolicyRevision: 0 }))
  expect(f.state.governance.batches[0]?.status).toBe('review')
})

it('does not authorize historical capture when a legacy permission lacks its start time', async () => {
  for (const mode of ['conversation', 'material'] as const) {
    const f = fixture()
    if (mode === 'conversation') f.state.governance.conversationsSince = null
    else f.state.governance.materialsSince = null
    if (f.source.ref.kind !== 'conversation') throw new Error('Expected conversation identity')
    expect(await f.manager.freeze({ id: brandString<AtlasLearningBatchId>('legacy-start'), ifPolicyRevision: 0,
      ...mode === 'conversation' ? { conversation: { sessionId: f.sessionId, messageIds: [f.source.ref.messageId] } } :
        { materials: [{ id: f.materialId, ifVersion: 'material-v1' }] } })).toEqual({ ok: false, code: 'source-unavailable' })
  }
})

it('updates legacy selected revisions and creates only explicitly selected new identities during revision', async () => {
  for (const mode of ['legacy-existing', 'create-new', 'duplicate-selection'] as const) {
    const f = fixture(); const prior = f.addEntry()
    const suggestion = { key: 'contact', name: '秦岚', type: 'person' as const, aliases: [], description: '',
      sourceId: f.source.ref.id, quote: f.source.text }
    const draft = await f.prepare({ change: 'revise', targetId: prior.id, ifVersion: prior.version, entitySuggestions: [suggestion] })
    const existingId = brandString<import('../src/types.ts').AtlasEntityId>('legacy-person')
    if (mode === 'legacy-existing') f.state.entities.push({ id: existingId, name: '秦岚', aliases: [], scope: f.source.scope })
    const selections = mode === 'legacy-existing' ? [{ key: 'contact', entityId: existingId, ifRevision: 1 }] :
      mode === 'create-new' ? [{ key: 'contact' }] : [{ key: 'contact' }, { key: 'contact' }]
    const before = structuredClone(f.state)
    const result = await f.manager.review({ id: draft.id, ifPolicyRevision: 0, action: 'accept', entitySelections: selections })
    if (mode === 'duplicate-selection') { expect(result).toEqual({ ok: false, code: 'invalid' }); expect(f.state).toEqual(before) }
    else { expect(value(result).status).toBe('accepted'); expect(f.state.entries[0]?.entities).toHaveLength(1) }
  }
})

it('rejects revision when a persisted merge chain loses an unobserved intermediate identity', async () => {
  const f = fixture(); const prior = f.addEntry()
  const decoded = snapshotSchema.parse({ ...f.state, entities: [
    { id: 'old-identity', name: '旧身份', aliases: [], scope: prior.scope, revision: 1, mergedInto: 'intermediate',
      independent: { name: false, aliases: [] }, evidence: [{ memoryId: prior.id, revision: prior.revision, name: true, aliases: [] }] },
    { id: 'intermediate', name: '中间身份', aliases: [], scope: prior.scope, revision: 1, mergedInto: 'canonical',
      independent: { name: false, aliases: [] }, evidence: [{ memoryId: prior.id, revision: prior.revision, name: true, aliases: [] }] },
    { id: 'canonical', name: '秦岚', aliases: [], scope: prior.scope, revision: 1 },
  ], entries: [{ ...prior, entities: ['old-identity'] }] })
  Object.assign(f.state, decoded)
  const draft = await f.prepare({ change: 'revise', targetId: prior.id, ifVersion: prior.version })
  const before = structuredClone(f.state)
  expect(await f.review(draft.id)).toEqual({ ok: false, code: 'conflict' })
  expect(f.state).toEqual(before)
})

it('compares same-scope evidence and preserves the chosen wording and exact target version', async () => {
  const f = fixture()
  const prior = f.addEntry('雪松计划的周六评审由秦岚负责。')
  const draft = await f.prepare()
  const request = { id: draft.id, action: 'accept' as const, ifPolicyRevision: 0, supportTarget: { id: prior.id, version: prior.version } }
  expect(await f.manager.review({ ...request, supportTarget: { id: prior.id, version: 'stale' } })).toEqual({ ok: false, code: 'conflict' })
  const other = f.addEntry(f.source.text)
  other.scope = { kind: 'project', key: '/other' }
  other.source.refs = [f.source.ref]
  expect(await f.manager.review({ ...request, supportTarget: { id: other.id, version: other.version } })).toEqual({ ok: false, code: 'conflict' })
  expect(value(await f.manager.review(request)).resultId).toBe(prior.id)
  expect(f.state.entries[0]).toMatchObject({ text: prior.text, source: { refs: [f.source.ref] } })
  expect(f.state.governance.changes[0]?.action).toBe('support')
})

it('confirms a matching feedback candidate once and keeps different facts from the same message independent', async () => {
  const f = fixture()
  const draft = await f.prepare()
  const candidate = f.addEntry(f.source.text)
  candidate.status = 'candidate'; candidate.source.refs = [f.source.ref]
  const second = f.addEntry('周六评审在总部召开。')
  second.status = 'candidate'; second.source.refs = [f.source.ref]
  const both = await Promise.all([f.review(draft.id), f.review(draft.id)])
  expect(both.map(result => value(result).resultId)).toEqual([candidate.id, candidate.id])
  expect(f.state.entries.map(entry => entry.status)).toEqual(['confirmed', 'candidate'])
  expect(f.state.governance.changes).toHaveLength(1)
})

it('keeps a paraphrased create pending when the independent audit calls it duplicate or supporting', async () => {
  for (const relation of ['duplicate', 'support'] as const) {
    const f = fixture(); f.addEntry('雪松计划的周六评审由秦岚负责。')
    const draft = await f.prepare()
    const audit = f.audit(draft.id)
    audit.relation.choice = relation
    f.decision(audit)
    expect(await f.admit(draft.id)).toEqual({ ok: false, code: 'permission-denied' })
    expect(f.state.governance.proposals[0]?.status).toBe('pending')
    expect(f.state.entries).toHaveLength(1)
  }
})

it('rechecks a legacy unfinished batch under the source scope and cannot broaden an existing proposal on retry', async () => {
  const f = fixture()
  f.source.scope = { kind: 'session', key: f.sessionId }
  const request = { id: brandString<AtlasLearningBatchId>('legacy-scope'), ifPolicyRevision: 0,
    conversation: { sessionId: f.sessionId, messageIds: [brandString<MessageId>('source-message')] } }
  value(await f.manager.freeze(request))
  f.state.governance.batches[0]!.scope = { kind: 'personal' }
  expect(value(await f.manager.freeze(request)).batch.scope).toEqual(f.source.scope)
  f.source.scope = { kind: 'personal' }
  expect(await f.manager.freeze(request)).toEqual({ ok: false, code: 'conflict' })
})

it('retains the standing rule when the audit identifies a one-time exception', async () => {
  const f = fixture(); const standing = f.addEntry('每周二评审。')
  f.source.text = '仅本周三评审。'
  const proposal = await f.prepare()
  const decision = f.audit(proposal.id); decision.value.choice = 'temporary'; f.decision(decision)
  expect(await f.admit(proposal.id)).toEqual({ ok: false, code: 'permission-denied' })
  expect(f.state.entries.map(entry => entry.text)).toEqual([standing.text])
  expect(f.state.governance.proposals[0]?.status).toBe('pending')
})
