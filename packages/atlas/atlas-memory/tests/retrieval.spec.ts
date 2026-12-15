/** 全文查询、实体扩展及派生库恢复使用独立临时目录，不调用外部模型。 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRetrieval } from '../src/retrieval.ts'
import { ForeignMemoryIndexError } from '../src/search-index.ts'
import { memoryFtsQuery, memoryRelevance } from '../src/relevance.ts'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemoryEntity, MemorySnapshot } from '../src/types.ts'
import type { MemoryRetrievalLimits } from '../src/retrieval-types.ts'
import type { MemoryRetrievalOptions } from '../src/retrieval.ts'

const roots: string[] = []; const retrievals: MemoryRetrieval[] = []
afterEach(async () => {
  await Promise.all(retrievals.splice(0).map(value => value.close()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})
async function path(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'atlas-retrieval-')); roots.push(root); return join(root, 'memory.sqlite')
}
function entry(id: string, text: string, extra: Partial<MemoryEntry> = {}): MemoryEntry {
  return { id: id as AtlasMemoryId, revision: 1, version: `version-${id}`, kind: 'fact', scope: { kind: 'personal' },
    title: text, text, source: { text, label: '合成来源' }, status: 'confirmed', enabled: true, history: [], entities: [],
    validations: [], reusedSessions: [], createdAt: 0, updatedAt: 0, ...extra }
}
function entity(id: string, name: string): MemoryEntity {
  return { id: id as AtlasEntityId, name, aliases: [], scope: { kind: 'personal' }, type: 'unclassified', revision: 1 }
}
function snapshot(entries: MemoryEntry[], entities: MemoryEntity[] = []): MemorySnapshot {
  return { revision: 1, entries, entities, relations: [], controls: { recall: true, capture: true, sessions: {} } }
}
function retrieval(current: () => MemorySnapshot,
  options: Omit<Partial<MemoryRetrievalOptions>, 'limits'> & { limits?: Partial<MemoryRetrievalLimits> } = {}): MemoryRetrieval {
  const value = new MemoryRetrieval({ path: ':memory:', current,
    ...options, limits: { candidateLimit: 16, expansionLimit: 8, rrfK: 60, minLexicalCoverage: 0.5,
      minSemanticSimilarity: 0.6, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05, ...options.limits } })
  retrievals.push(value); return value
}
function ids(result: Awaited<ReturnType<MemoryRetrieval['query']>>): string[] { return result.candidates.map(row => row.id) }

it('uses Chinese BM25 and single-character names without interpreting FTS operators', async () => {
  const person = entity('person', '王')
  const old = entry('old', '王负责星河项目发布', { entities: [person.id] })
  const unrelated = entry('other', '其他项目无需发布')
  const state = snapshot([old, unrelated], [person]); const value = retrieval(() => state)
  expect(memoryRelevance(old, '王')).toBe(1)
  expect(memoryFtsQuery('" OR * NOT 星河')).toBe('"or" OR "not" OR "星河"')
  const result = await value.query({ query: '王', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  expect(ids(result)).toEqual([old.id])
  expect(result.candidates[0]?.channels).toContain('exact')
  expect(value.status).toMatchObject({ state: 'ready', indexedEntries: 2 })
})

it('does not interpret a character inside a question word as a person mention', async () => {
  const person = entity('person', '何')
  const fact = entry('fact', '何负责采购', { entities: [person.id] })
  const state = snapshot([fact], [person]); const value = retrieval(() => state)
  const general = await value.query({ query: '如何恢复系统', purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  expect(ids(general)).toEqual([])
  const named = await value.query({ query: '何负责什么', purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  expect(named.candidates[0]?.channels).toContain('exact')
})

it('rejects an unknown explicit code without treating URLs or versions as project codes', async () => {
  const fact = entry('fact', '线上数据库升级需要准备回滚方案'); const state = snapshot([fact])
  const value = retrieval(() => state, { semantic: async () => ({ hits: [{ id: fact.id, score: 0.9 }],
    covered: 1, total: 1, state: 'complete' }) })
  const query = (text: string, purpose: 'recall' | 'learning' = 'recall') => value.query({ query: text, purpose, eligible: [fact] },
    new AbortController().signal)
  expect(ids(await query('工程Ｍ９００应该如何升级'))).toEqual([])
  expect(ids(await query('v2升级参见https://example.test/M900 HTTP429'))).toEqual([fact.id])
  expect(ids(await query('工程M900升级', 'learning'))).toEqual([fact.id])
})

it('matches the subject of a question with listed alternatives without using the suggested answers as evidence', async () => {
  const fact = entry('return-desk', 'The standing badge return desk for Copper Oriole is Larch.')
  const other = entry('other-desk', 'The standing badge return desk for Amber Cormorant is Pine.')
  const state = snapshot([fact, other])
  const value = retrieval(() => state)
  const query = async (text: string) => ids(await value.query({ query: text, purpose: 'recall', eligible: [fact, other] },
    new AbortController().signal))
  expect(await query('Where should I return a Copper Oriole badge once this month is over?\nA. Pine\nB. Larch\nC. Unknown\nAnswer in JSON.'))
    .toEqual([fact.id])
  expect(await query('Where should I return a Jade Plover badge next month?\nA. Pine\nB. Larch\nC. Unknown\nAnswer in JSON.'))
    .toEqual([])
})

it('retains the recurring subject of a Chinese role question alongside formatting instructions', async () => {
  const fact = entry('responsibility', '栀木展厅的每月复核统一由夏榆负责。')
  const other = entry('other-role', '枫南展厅的每月复核统一由郁槐负责。')
  const state = snapshot([fact, other]); const value = retrieval(() => state, { limits: { minLexicalCoverage: 0.35 } })
  const result = await value.query({ query: '下季度栀木展厅的月度复核应交给谁？\nA. 郁槐\nB. 夏榆\nC. 不确定\n请按要求提交选择结果。',
    purpose: 'recall', eligible: [fact, other] }, new AbortController().signal)
  expect(ids(result)).toEqual([fact.id])
  const withContext = await value.query({ query: '我在更新栀木展厅职责表，谁是月度复核长期负责人？',
    purpose: 'recall', eligible: [fact, other] }, new AbortController().signal)
  expect(ids(withContext)).toEqual([fact.id])
})

it('requires an attribute match beyond the organization name in an unlinked fact', async () => {
  const fact = entry('entrance', '雨棠剧社的固定排练入口是南门。')
  const state = snapshot([fact])
  const value = retrieval(() => state, { limits: { minLexicalCoverage: 0.35 } })
  const query = async (text: string) => ids(await value.query({ query: text, purpose: 'recall', eligible: [fact] },
    new AbortController().signal))
  expect(await query('雨棠剧社的固定排练入口是哪道门？')).toEqual([fact.id])
  expect(await query('雨棠剧社的固定演出服存放地点在哪里？')).toEqual([])
  expect(await query('木岸剧社的固定排练入口是哪道门？')).toEqual([])
})

it('filters allowed versions before the lexical candidate limit', async () => {
  const hidden = Array.from({ length: 200 }, (_, index) => entry(`a-${index}`, '星河发布负责人',
    { scope: { kind: 'project', key: '/another-project' } }))
  const allowed = entry('z-allowed', '星河发布安排')
  const state = snapshot([...hidden, allowed]); const value = retrieval(() => state,
    { limits: { candidateLimit: 1, expansionLimit: 0, rrfK: 60 } })
  const result = await value.query({ query: '星河发布', purpose: 'recall', eligible: [allowed] }, new AbortController().signal)
  expect(ids(result)).toEqual([allowed.id])
  expect(result.coverage).toMatchObject({ eligible: 1, lexical: 1, state: 'lexical-only' })
})

it('adds explicitly linked evidence and excludes candidates, expired facts and inaccessible projects', async () => {
  const person = entity('person', '陈敏'); const project = entity('project', '星河')
  const owner = entry('owner', '星河由陈敏负责', { entities: [person.id, project.id] })
  const schedule = entry('schedule', '陈敏每周四下午沟通', { entities: [person.id] })
  const candidate = entry('candidate', '陈敏周五也可以沟通', { entities: [person.id], status: 'candidate' })
  const expired = entry('expired', '陈敏旧的周一安排', { entities: [person.id], validUntil: 1 })
  const other = entry('private', '另一项目秘密安排', { entities: [person.id], scope: { kind: 'project', key: '/private' } })
  const state = snapshot([owner, schedule, candidate, expired, other], [person, project])
  const value = retrieval(() => state)
  const result = await value.query({ query: '星河沟通', purpose: 'recall',
    eligible: [owner, schedule, candidate, expired] }, new AbortController().signal)
  expect(ids(result)).toEqual([owner.id, schedule.id])
  expect(result.candidates[1]).toMatchObject({ channels: ['lexical', 'entity'], path: { entityId: person.id, seedId: owner.id } })
  const management = await value.query({ query: '陈敏', purpose: 'management', eligible: [candidate] }, new AbortController().signal)
  expect(ids(management)).toEqual([candidate.id])
})

it('promotes an existing semantic neighbor only from an exact entity seed', async () => {
  const person = entity('person', '陈敏'); const project = entity('project', '星河')
  const owner = entry('owner', '星河由陈敏负责', { entities: [person.id, project.id] })
  const schedule = entry('schedule', '陈敏每周四下午沟通', { entities: [person.id] })
  const unrelated = entry('unrelated', '另一团队每周三下午沟通')
  const state = snapshot([owner, schedule, unrelated], [person, project])
  const value = retrieval(() => state, { semantic: async () => ({
    hits: [unrelated.id, schedule.id, owner.id].map(id => ({ id, score: 0.9 })),
    covered: 3, total: 3, state: 'complete' }) })
  const result = await value.query({ query: '星河什么时候讨论', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  expect(result.candidates.slice(0, 2).map(row => row.id)).toEqual([owner.id, schedule.id])
  expect(result.candidates.find(row => row.id === schedule.id)).toMatchObject({ channels: ['semantic', 'entity'],
    path: { entityId: person.id, seedId: owner.id } })
  const noAnchor = await value.query({ query: '沟通讨论', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  expect(noAnchor.candidates.every(row => !row.channels.includes('entity'))).toBe(true)
  const direct = retrieval(() => state, { limits: { candidateLimit: 16, expansionLimit: 0, rrfK: 60 },
    semantic: async () => ({ hits: [schedule.id, owner.id].map(id => ({ id, score: 0.9 })), covered: 3, total: 3, state: 'complete' }) })
  const disabled = await direct.query({ query: '星河什么时候讨论', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  expect(disabled.candidates.every(row => row.path === undefined && !row.channels.includes('entity'))).toBe(true)
})

it('retains lexical evidence when semantic scores are empty and distinguishes coverage from hits', async () => {
  const fact = entry('fact', '周报在每周四提交'); const state = snapshot([fact])
  const value = retrieval(() => state, { semantic: async entries => ({ hits: [], covered: entries.length,
    total: entries.length, state: 'complete' }) })
  const result = await value.query({ query: '周报何时提交', purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  expect(ids(result)).toEqual([fact.id])
  expect(result.coverage).toEqual({ eligible: 1, lexical: 1, semantic: 1, semanticTotal: 1, state: 'complete' })
})

it('rechecks validity intervals without requiring a new knowledge version', async () => {
  vi.useFakeTimers({ now: 50 })
  try {
    const fact = entry('timed', '周报提交时间', { validFrom: 100, validUntil: 200 })
    const state = snapshot([fact]); const value = retrieval(() => state)
    const query = () => value.query({ query: '周报', purpose: 'recall', eligible: [fact] }, new AbortController().signal)
    expect(ids(await query())).toEqual([])
    vi.setSystemTime(150)
    value.cache.write('model', fact.id, fact.version, [1, 0])
    expect(ids(await query())).toEqual([fact.id])
    vi.setSystemTime(200)
    expect(ids(await query())).toEqual([])
    expect(value.status.cachedVectors).toBe(0)
    expect(state.entries[0]?.version).toBe(fact.version)
  } finally { vi.useRealTimers() }
})

it('rejects stale versions after an asynchronous semantic lookup', async () => {
  const fact = entry('fact', '供应商返回429需等待重试'); let state = snapshot([fact])
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  const value = retrieval(() => state, { semantic: async () => {
    entered.resolve(undefined); await release.promise
    return { hits: [{ id: fact.id, score: 0.9 }], covered: 1, total: 1, state: 'complete' }
  } })
  const pending = value.query({ query: '限流恢复', purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  await entered.promise
  state = { ...state, revision: 2, entries: [{ ...fact, version: 'revised', text: '已修订' }] }
  release.resolve(undefined)
  expect(ids(await pending)).toEqual([])
})

it('persists vectors independently and rebuilds local text without semantic requests', async () => {
  const file = await path(); const fact = entry('fact', '周报周四提交'); const state = snapshot([fact])
  let requests = 0
  const first = retrieval(() => state, { path: file, semantic: async (entries) => {
    requests++; return { hits: [], covered: 0, total: entries.length, state: 'disabled' }
  } })
  first.cache.write('model', fact.id, fact.version, [1, 0])
  first.reconcile(state, true)
  expect(requests).toBe(0)
  await first.close()
  const second = retrieval(() => state, { path: file })
  expect(second.cache.read('model', fact.id, fact.version)).toEqual({ dimensions: 2, vector: [1, 0] })
  expect(second.status).toMatchObject({ state: 'ready', indexedEntries: 1, cachedVectors: 1 })
  expect(ids(await second.query({ query: '周报', purpose: 'recall', eligible: [fact] }, new AbortController().signal))).toEqual([fact.id])
})

it('refuses a foreign database without changing it', async () => {
  const file = await path(); const db = new DatabaseSync(file)
  try { db.exec('CREATE TABLE private_data(value TEXT); INSERT INTO private_data VALUES(\'untouched\'); PRAGMA application_id=42') }
  finally { db.close() }
  const before = await readFile(file)
  expect(() => new MemoryRetrieval({ path: file, current: () => snapshot([]),
    limits: { candidateLimit: 10, expansionLimit: 0, rrfK: 60, minLexicalCoverage: 0.5,
      minSemanticSimilarity: 0.6, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05 } })).toThrow(ForeignMemoryIndexError)
  expect(await readFile(file)).toEqual(before)
})

it('isolates a broken owned index and can rebuild it without losing authoritative facts', async () => {
  const file = await path(); const fact = entry('fact', '周报周四提交'); const state = snapshot([fact])
  const value = retrieval(() => state, { path: file })
  const db = new DatabaseSync(file)
  try { db.exec('DROP TABLE memory_fts') } finally { db.close() }
  expect(ids(await value.query({ query: '周报', purpose: 'recall', eligible: [fact] }, new AbortController().signal))).toEqual([fact.id])
  expect(value.status).toMatchObject({ state: 'degraded', error: 'index-unavailable' })
  value.reconcile(state, true)
  expect(value.status).toMatchObject({ state: 'ready', error: null, indexedEntries: 1 })
  expect(ids(await value.query({ query: '周报', purpose: 'recall', eligible: [fact] }, new AbortController().signal))).toEqual([fact.id])
})

it('closes only after its asynchronous query settles and prevents future queries', async () => {
  const entered = Promise.withResolvers<undefined>(); const fact = entry('fact', '周报周四提交'); const state = snapshot([fact])
  const value = retrieval(() => state, { semantic: async (_entries, _query, signal) => {
    entered.resolve(undefined)
    await new Promise<void>((_resolve, reject) => {
      const abort = (): void => { reject(new Error('Synthetic retrieval cancelled')) }
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true })
    })
    return { hits: [], covered: 0, total: 1, state: 'failed' }
  } })
  const result = value.query({ query: '周报', purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  const rejected = expect(result).rejects.toBeDefined()
  await entered.promise; await value.close(); await rejected
  expect(value.status.state).toBe('closed')
  await expect(value.query({ query: '周报', purpose: 'recall', eligible: [fact] }, new AbortController().signal)).rejects.toThrow('closed')
})

it('uses current supported relations while ignoring orphan, stale, forgotten and cross-scope endpoints', async () => {
  const first = entity('first', '资料库'); const second = entity('second', '维护人')
  const foreign = { ...entity('foreign', '其他范围'), scope: { kind: 'project' as const, key: '/private' } }
  const removed = { ...entity('removed', '已移除'), removed: true }
  const missing = 'missing-entity' as AtlasEntityId
  const fact = entry('fact', '维护记录', { entities: [missing, foreign.id, removed.id] })
  const forgotten = entry('forgotten', '已经遗忘', { status: 'forgotten' })
  const state = snapshot([fact, forgotten], [first, second, foreign, removed])
  state.relations = [
    { from: first.id, to: second.id, memoryId: 'orphan' as AtlasMemoryId, label: 'orphan' },
    { from: first.id, to: second.id, memoryId: forgotten.id, label: 'forgotten' },
    { from: first.id, to: second.id, memoryId: fact.id, label: 'stale', revision: 2 },
    { from: first.id, to: second.id, memoryId: fact.id, label: 'current' },
    { from: missing, to: foreign.id, memoryId: fact.id, label: 'invalid endpoints', revision: 1 },
  ]
  const value = retrieval(() => state)
  expect(ids(await value.query({ query: first.name, purpose: 'recall', eligible: state.entries }, new AbortController().signal)))
    .toEqual([fact.id])
  expect(ids(await value.query({ query: foreign.name, purpose: 'recall', eligible: state.entries }, new AbortController().signal)))
    .toEqual([])
})

it('keeps resource-name case and resolves complete record identifiers', async () => {
  const resource = entity('resource', '/Repo/CaseA'); resource.aliases = ['CaseA']
  const fact = entry('record_42', '维护文档', { entities: [resource.id] }); const state = snapshot([fact], [resource])
  const value = retrieval(() => state)
  const query = (text: string) => value.query({ query: text, purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  expect(ids(await query('/Repo/CaseA'))).toEqual([fact.id])
  expect(ids(await query('/repo/casea'))).toEqual([])
  expect(ids(await query('record_42'))).toEqual([fact.id])
  expect(memoryFtsQuery('如何')).toBeNull()
  expect(memoryRelevance(fact, '')).toBe(0)
})

it('preserves valid representation reuse across metadata revisions and exposes explicit cache pruning', async () => {
  const fact = entry('fact', '周报规则'); let state = snapshot([fact]); const value = retrieval(() => state)
  value.cache.write('model', fact.id, fact.version, [1, 0], 'same-representation')
  state = { ...state, revision: 2, entries: [{ ...fact, version: 'metadata-revision' }] }; value.reconcile(state)
  expect(value.cache.readRepresentation?.('model', fact.id, 'same-representation')).toEqual({ dimensions: 2, vector: [1, 0] })
  expect(value.cache.count('model')).toBe(1)
  value.cache.prune(() => false); expect(value.status.cachedVectors).toBe(0)
  value.cache.write('model', fact.id, state.entries[0]?.version ?? '', [1, 0]); value.cache.clear()
  expect(value.status.cachedVectors).toBe(0)
})

it('keeps lexical fallback observable when the configured index cannot be opened', async () => {
  const file = await path(); await mkdir(file)
  const first = entry('first', '周报流程'); const second = entry('second', '周报延期'); const third = entry('third', '周报流程')
  const state = snapshot([first, second, third]); const value = retrieval(() => state, { path: file })
  expect(value.status.state).toBe('degraded')
  expect(ids(await value.query({ query: '周报流程', purpose: 'recall', eligible: state.entries }, new AbortController().signal)))
    .toEqual([first.id, third.id])
  value.reconcile(state, true); expect(value.status.state).toBe('degraded')
  const close = value.close(); expect(value.status.state).toBe('closed'); await close
  value.reconcile(state); value.cache.write('model', first.id, first.version, [1, 0]); value.cache.clear()
  expect(value.cache.read('model', first.id, first.version)).toBeUndefined()
  expect(() => new MemoryRetrieval({ path: 'relative.sqlite', current: () => state,
    limits: { candidateLimit: 1, expansionLimit: 0, rrfK: 60, minLexicalCoverage: 0.35,
      minSemanticSimilarity: 0.45, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05 } })).toThrow('absolute')
})

it('honors cancellation before lookup without invoking the semantic provider', async () => {
  const state = snapshot([entry('fact', '周报')]); let requests = 0
  const value = retrieval(() => state, { semantic: async () => {
    requests++; return { hits: [], covered: 0, total: 0, state: 'disabled' }
  } })
  const controller = new AbortController(); const reason = new Error('Already cancelled'); controller.abort(reason)
  await expect(value.query({ query: '周报', purpose: 'recall', eligible: state.entries }, controller.signal)).rejects.toBe(reason)
  expect(requests).toBe(0)
})

it('matches complete multiword names and symbolic aliases without accepting a longer project code', async () => {
  const project = entity('north', 'North Star'); project.aliases = ['C++', '北极计划N20']
  const fact = entry('fact', '部署窗口已批准', { entities: [project.id] }); const state = snapshot([fact], [project])
  const value = retrieval(() => state)
  const query = (text: string) => value.query({ query: text, purpose: 'recall', eligible: [fact] }, new AbortController().signal)
  expect(ids(await query('North Star'))).toEqual([fact.id])
  expect(ids(await query('C++'))).toEqual([fact.id])
  expect(ids(await query('北极计划N200'))).toEqual([])
})

it('bounds and orders explicit neighbors while keeping the most specific matching object name', async () => {
  const project = entity('project', '星河'); project.aliases = ['星河项目', 'A计划']
  const person = entity('person', '陈敏')
  const owner = entry('owner', '星河项目由陈敏负责', { entities: [project.id, person.id] })
  const contact = entry('a-contact', '陈敏沟通方式使用电话', { entities: [person.id] })
  const schedule = entry('b-schedule', '陈敏沟通时间为周四', { entities: [person.id] })
  const unrelated = entry('c-other', '陈敏负责合同审查', { entities: [person.id] })
  const state = snapshot([owner, contact, schedule, unrelated], [project, person])
  const value = retrieval(() => state, { limits: { expansionLimit: 1 } })
  const result = await value.query({ query: '星河项目沟通', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  expect(ids(result)).toEqual([owner.id, contact.id])
  expect(result.coverage.semanticTotal).toBe(2)
  expect(ids(await value.query({ query: 'A计划', purpose: 'recall', eligible: state.entries }, new AbortController().signal)))
    .toEqual([owner.id, contact.id])
  const broad = await value.query({ query: '陈敏', purpose: 'management', eligible: state.entries }, new AbortController().signal)
  expect(ids(broad)).toHaveLength(4)
})

it('does not bridge between independently named projects that lack joint supporting evidence', async () => {
  const first = entity('first', '星河'); const second = entity('second', '远山')
  const firstEntry = entry('first-record', '星河负责人为陈敏', { entities: [first.id] })
  const secondEntry = entry('second-record', '远山负责人为林白', { entities: [second.id] })
  const state = snapshot([firstEntry, secondEntry], [first, second]); const value = retrieval(() => state)
  expect(ids(await value.query({ query: '星河和远山共同负责人', purpose: 'recall', eligible: state.entries }, new AbortController().signal)))
    .toEqual([])
})

it('rechecks a same-sized semantic domain when validity changes during an asynchronous request', async () => {
  vi.useFakeTimers({ now: 50 })
  try {
    const first = entry('first', '周报旧安排', { validUntil: 100 })
    const next = entry('next', '周报新安排', { validFrom: 100 })
    const state = snapshot([first, next]); const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const value = retrieval(() => state, { semantic: async () => {
      entered.resolve(undefined); await release.promise
      return { hits: [{ id: first.id, score: 0.9 }], covered: 1, total: 1, state: 'complete' }
    } })
    const pending = value.query({ query: '周报', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
    try { await entered.promise; vi.setSystemTime(150) } finally { release.resolve(undefined) }
    const result = await pending
    expect(ids(result)).toEqual([next.id])
    expect(result.coverage).toMatchObject({ semantic: 0, semanticTotal: 1, state: 'partial' })
  } finally { vi.useRealTimers() }
})

it('orders equal fused scores by the stable record identifier', async () => {
  const person = entity('person', '陈敏')
  const first = entry('a-first', '陈敏负责', { entities: [person.id] })
  const second = entry('b-second', '陈敏负责陈敏负责', { entities: [person.id] })
  const state = snapshot([first, second], [person]); const value = retrieval(() => state)
  const result = await value.query({ query: '陈敏', purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  expect(result.candidates.map(candidate => candidate.score)).toEqual([result.candidates[0]?.score, result.candidates[0]?.score])
  expect(ids(result)).toEqual([first.id, second.id])
})

it('explains evidence rejection and unknown identifiers without changing retrieval or retaining query text', async () => {
  const supported = entry('supported', '发布需要确认回滚和健康检查')
  const weak = entry('weak', '发布版本号由其他部门记录')
  const unrelated = entry('unrelated', '采购预算由财务批准')
  const state = snapshot([supported, weak, unrelated]); const value = retrieval(() => state,
    { limits: { minLexicalCoverage: 0.8 } })
  const request = { query: '发布需要确认回滚和健康检查', purpose: 'recall' as const, eligible: state.entries }
  const normal = await value.query(request, new AbortController().signal)
  const diagnosed = await value.query({ ...request, diagnosticLimit: 16 }, new AbortController().signal)
  expect(diagnosed.candidates).toEqual(normal.candidates)
  expect(normal.diagnostics).toBeUndefined()
  expect(diagnosed.diagnostics).toMatchObject({ total: 3, omitted: 0 })
  expect(diagnosed.diagnostics?.rows.find(row => row.id === supported.id)).toMatchObject({ reason: 'selected',
    evidence: { accepted: true, lexicalCoverage: 1 } })
  expect(diagnosed.diagnostics?.rows.find(row => row.id === weak.id)).toMatchObject({ reason: 'evidence',
    evidence: { accepted: false, reason: 'insufficient-evidence' } })
  expect(diagnosed.diagnostics?.rows.find(row => row.id === unrelated.id)).toMatchObject({ reason: 'no-candidate' })
  expect(JSON.stringify(diagnosed.diagnostics)).not.toContain(supported.text)
  const unknown = await value.query({ ...request, query: '工程M900如何发布', diagnosticLimit: 1 }, new AbortController().signal)
  expect(unknown.candidates).toEqual([])
  expect(unknown.diagnostics).toMatchObject({ unknownIdentifier: true, total: 3, omitted: 2 })
  expect(unknown.diagnostics?.rows).toHaveLength(1)
  expect(unknown.diagnostics?.rows[0]).toMatchObject({ reason: 'unknown-identifier' })
})
