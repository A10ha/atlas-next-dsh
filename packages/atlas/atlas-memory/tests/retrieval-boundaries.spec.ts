/** SQLite 持久故障、冷启动裁剪与异步身份变更使用每例独立资源验证。 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MemoryRetrieval } from '../src/retrieval.ts'
import type { MemoryRetrievalLimits } from '../src/retrieval-types.ts'
import type { MemoryRetrievalOptions } from '../src/retrieval.ts'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemorySnapshot } from '../src/types.ts'

const roots: string[] = []
const retrievals: MemoryRetrieval[] = []
afterEach(async () => {
  await Promise.all(retrievals.splice(0).map(value => value.close()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})
async function file(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'atlas-retrieval-boundary-')); roots.push(root)
  return join(root, 'memory.sqlite')
}
function entry(id: string, text = '周报每周四提交'): MemoryEntry {
  return { id: brandString<AtlasMemoryId>(id), kind: 'fact', scope: { kind: 'personal' }, title: id, text,
    source: { text, label: '合成来源' }, revision: 1, version: `${id}-v1`, status: 'confirmed', enabled: true,
    entities: [], validations: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
}
function snapshot(entries: MemoryEntry[]): MemorySnapshot {
  return { revision: 1, entries, entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} } }
}
function retrieval(current: () => MemorySnapshot, options: Omit<Partial<MemoryRetrievalOptions>, 'limits'> & { limits?: Partial<MemoryRetrievalLimits> } = {}): MemoryRetrieval {
  const value = new MemoryRetrieval({ path: ':memory:', current, ...options, limits: { candidateLimit: 8, expansionLimit: 4, rrfK: 60, minLexicalCoverage: 0.5, minSemanticSimilarity: 0.6, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05, ...options.limits } })
  retrievals.push(value); return value
}
const signal = (): AbortSignal => new AbortController().signal

it('prunes obsolete, disabled and forgotten durable vectors before cold-start reuse', async () => {
  const path = await file()
  const changed = entry('changed'); const disabled = entry('disabled'); const forgotten = entry('forgotten'); const retained = entry('retained')
  const before = snapshot([changed, disabled, forgotten, retained])
  const first = retrieval(() => before, { path })
  for (const fact of before.entries) first.cache.write('model-one', fact.id, fact.version, [1, 0])
  first.cache.write('model-two', retained.id, retained.version, [0, 1])
  await first.close()
  const current = snapshot([{ ...changed, version: 'changed-v2', text: '新知识' }, { ...disabled, enabled: false },
    { ...forgotten, status: 'forgotten' }, retained])
  const second = retrieval(() => current, { path })
  for (const fact of [changed, disabled, forgotten]) expect(second.cache.read('model-one', fact.id, fact.version)).toBeUndefined()
  expect(second.cache.read('model-one', retained.id, retained.version)).toEqual({ dimensions: 2, vector: [1, 0] })
  expect(second.cache.read('model-two', retained.id, retained.version)).toEqual({ dimensions: 2, vector: [0, 1] })
  expect(second.status.cachedVectors).toBe(2)
})

it('isolates an invalid persisted vector BLOB while keeping authoritative lexical evidence usable', async () => {
  const path = await file(); const fact = entry('fact'); const state = snapshot([fact])
  const first = retrieval(() => state, { path })
  first.cache.write('model', fact.id, fact.version, [1, 0]); await first.close()
  const database = new DatabaseSync(path)
  try { database.exec("UPDATE memory_vectors SET data=X'00000000'") } finally { database.close() }
  const second = retrieval(() => state, { path }); const before = structuredClone(state)
  expect(second.cache.read('model', fact.id, fact.version)).toBeUndefined()
  expect(second.status.state).toBe('degraded')
  const result = await second.query({ query: '周报', purpose: 'recall', eligible: [fact] }, signal())
  expect(result.candidates.map(value => value.id)).toEqual([fact.id])
  expect(state).toEqual(before)
})

it('keeps a committed snapshot available when a failed rebuild discovers a replacement foreign database', async () => {
  const path = await file(); const fact = entry('fact'); let state = snapshot([fact])
  const value = retrieval(() => state, { path })
  const broken = new DatabaseSync(path)
  try { broken.exec('DROP TABLE memory_fts') } finally { broken.close() }
  await value.query({ query: '周报', purpose: 'recall', eligible: [fact] }, signal())
  expect(value.status.state).toBe('degraded')
  await rm(path)
  const foreign = new DatabaseSync(path)
  try { foreign.exec("CREATE TABLE external_data(value TEXT); INSERT INTO external_data VALUES('untouched'); PRAGMA application_id=42") }
  finally { foreign.close() }
  const bytes = await readFile(path)
  const updated = { ...fact, version: 'fact-v2', text: '周报改为周五提交' }
  state = { ...state, revision: 2, entries: [updated] }
  expect(() => { value.reconcile(state, true) }).not.toThrow()
  expect(value.status).toMatchObject({ state: 'degraded', revision: 2, error: 'index-unavailable' })
  const result = await value.query({ query: '周报', purpose: 'recall', eligible: [updated] }, signal())
  expect(result.candidates).toMatchObject([{ id: fact.id, version: 'fact-v2' }])
  expect(await readFile(path)).toEqual(bytes)
})

it('discards a late semantic reply after caller cancellation without disabling later management reads', async () => {
  const fact = entry('fact'); const state = snapshot([fact])
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  const value = retrieval(() => state, { semantic: async () => {
    entered.resolve(undefined); await release.promise
    return { hits: [fact.id].map(id => ({ id, score: 0.9 })), covered: 1, total: 1, state: 'complete' }
  } })
  const controller = new AbortController(); const reason = new Error('Caller cancelled the memory query')
  const pending = value.query({ query: '报告安排', purpose: 'recall', eligible: [fact] }, controller.signal)
  const rejected = expect(pending).rejects.toBe(reason)
  try { await entered.promise; controller.abort(reason) } finally { release.resolve(undefined) }
  await rejected
  const management = await value.query({ query: '周报', purpose: 'management', eligible: [fact] }, signal())
  expect(management.candidates.map(candidate => candidate.id)).toEqual([fact.id])
})

it('rejects an old-scope semantic result when the current knowledge moves to another project', async () => {
  const fact = entry('fact'); let state = snapshot([fact])
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  const value = retrieval(() => state, { semantic: async () => {
    entered.resolve(undefined); await release.promise
    return { hits: [fact.id].map(id => ({ id, score: 0.9 })), covered: 1, total: 1, state: 'complete' }
  } })
  const pending = value.query({ query: '报告安排', purpose: 'recall', eligible: [fact] }, signal())
  try {
    await entered.promise
    state = { ...state, revision: 2, entries: [{ ...fact, version: 'fact-v2', scope: { kind: 'project', key: '/synthetic/private' } }] }
  } finally { release.resolve(undefined) }
  const result = await pending
  expect(result.revision).toBe(2); expect(result.candidates).toEqual([]); expect(result.coverage.eligible).toBe(0)
})

it('recomputes merged identity names after an asynchronous undo while knowledge versions stay unchanged', async () => {
  const fact = entry('fact'); const source = brandString<AtlasEntityId>('source'); const target = brandString<AtlasEntityId>('target')
  fact.entities = [source]
  let state: MemorySnapshot = { ...snapshot([fact]), entities: [
    { id: source, name: '王', aliases: [], scope: fact.scope, mergedInto: target },
    { id: target, name: '陈敏', aliases: [], scope: fact.scope },
  ] }
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  const value = retrieval(() => state, { semantic: async () => {
    entered.resolve(undefined); await release.promise
    return { hits: [], covered: 1, total: 1, state: 'complete' }
  } })
  const pending = value.query({ query: '陈敏周报', purpose: 'recall', eligible: [fact] }, signal())
  try {
    await entered.promise
    const next = structuredClone(state); next.revision++; delete next.entities[0]!.mergedInto; state = next
  } finally { release.resolve(undefined) }
  expect((await pending).candidates).toEqual([])
  const current = await value.query({ query: '王', purpose: 'recall', eligible: [fact] }, signal())
  expect(current.candidates).toMatchObject([{ id: fact.id, channels: ['exact', 'lexical'] }])
})
