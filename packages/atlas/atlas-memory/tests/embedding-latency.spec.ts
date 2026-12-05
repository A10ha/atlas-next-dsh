/** 冷向量查询的首个可用结果与完整准备使用受控回环 HTTP 分别观察。 */
import { createServer, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MemoryEmbeddings } from '../src/embeddings.ts'
import { MemoryRetrieval } from '../src/retrieval.ts'
import { MemorySemanticBuild } from '../src/semantic-build.ts'
import type { MemoryEmbeddingBuildStatus } from '../src/embedding-index-types.ts'
import type { AtlasMemoryId, MemoryEmbeddingSettings, MemoryEntry, MemorySnapshot } from '../src/types.ts'

const query = '星河发布联系人'
const entriesCount = 960
const productBatchSize = 8
const servers: Server[] = []
const embeddings: MemoryEmbeddings[] = []
const retrievals: MemoryRetrieval[] = []
const builds: MemorySemanticBuild[] = []
afterEach(async () => {
  await Promise.all(builds.splice(0).map(value => value.close()))
  await Promise.all(retrievals.splice(0).map(value => value.close()))
  await Promise.all(embeddings.splice(0).map(value => value.close()))
  await Promise.all(servers.splice(0).map(async (server) => {
    if (!server.listening) return
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error === undefined) resolve(); else reject(error) }) })
  }))
})
function corpus(): MemorySnapshot {
  const entries: MemoryEntry[] = Array.from({ length: entriesCount }, (_, index) => ({
    id: brandString<AtlasMemoryId>(`synthetic-memory-${index}`), kind: 'fact', title: `记录${index}`,
    text: index === 0 ? '星河发布联系人是陈敏。' : `合成的设备维护记录${index}，包含检查和保养安排。`,
    source: { text: '固定合成来源', label: '合成样本' }, scope: { kind: 'personal' },
    version: 'v1', revision: 1, status: 'confirmed', enabled: true, entities: [], validations: [], history: [],
    reusedSessions: [], createdAt: 1, updatedAt: index,
  }))
  return { revision: 1, entries, entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} } }
}
async function fixture(state: MemorySnapshot, holdAfterFirst: boolean) {
  const inputs: string[][] = []
  const timestamps: number[] = []
  const awaiting: { response: ServerResponse; input: string[] }[] = []
  const secondRequest = Promise.withResolvers<undefined>()
  let released = !holdAfterFirst
  const reply = (response: ServerResponse, input: string[]): void => {
    response.end(JSON.stringify({ data: input.map((text, index) => ({ index,
      embedding: text.includes(query) ? [1, 0] : [0, 1] })) }))
  }
  const server = createServer((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = z.object({ input: z.array(z.string()) }).parse(JSON.parse(body)).input
      inputs.push(input); timestamps.push(performance.now())
      if (inputs.length === 2) secondRequest.resolve(undefined)
      if (!released && inputs.length > 1) awaiting.push({ response, input })
      else reply(response, input)
    })
  })
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing fixture server address')
  const settings: MemoryEmbeddingSettings = { enabled: true, endpoint: `http://127.0.0.1:${address.port}/embeddings`,
    model: 'controlled-latency-fixture', credentialRef: '', minSimilarity: 0.5 }
  const current = new Map(state.entries.map(entry => [entry.id, entry.version]))
  const records = new Map(state.entries.map(entry => [entry.id, entry]))
  const runtime = new MemoryEmbeddings({ settings: () => settings, metadata: () => ({ revision: 0, writable: true }),
    configure: async () => {}, credential: async () => undefined, current: (id, version) => current.get(id) === version,
    currentEntry: id => records.get(id), report: () => {} },
  { timeoutMs: 5000, maxResponseBytes: 65536, maxEntries: productBatchSize, maxInputChars: 16000,
    foregroundMaxEntries: 2, requestDeadlineMs: 1500, maxConcurrentRequests: 2 })
  embeddings.push(runtime)
  const retrieval = new MemoryRetrieval({ path: ':memory:', current: () => state,
    limits: { candidateLimit: 128, expansionLimit: 32, rrfK: 60,
      minLexicalCoverage: 0.5, minSemanticSimilarity: 0.6, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05 },
    semantic: (eligible, text, signal) => runtime.rank(eligible, text, signal) })
  retrievals.push(retrieval)
  return { runtime, retrieval, inputs, timestamps, secondRequest,
    release() { released = true; for (const pending of awaiting.splice(0)) reply(pending.response, pending.input) } }
}

it('returns the first usable result before unrelated cold-library batches are prepared', async () => {
  const state = corpus(); const controlled = await fixture(state, true)
  const controller = new AbortController(); const start = performance.now()
  const result = controlled.retrieval.query({ query, purpose: 'recall', eligible: state.entries }, controller.signal)
  const deadline = Promise.withResolvers<'deadline'>()
  const timer = setTimeout(() => { deadline.resolve('deadline') }, 1000)
  try {
    const first = await Promise.race([result.then(value => ({ kind: 'result' as const, value })),
      controlled.secondRequest.promise.then(() => ({ kind: 'full-library-request' as const })),
      deadline.promise.then(() => ({ kind: 'deadline' as const }))])
    expect(first.kind, JSON.stringify({ httpRequests: controlled.inputs.length,
      encodedInputs: controlled.inputs.flat().length, elapsedMs: performance.now() - start })).toBe('result')
    expect(controlled.inputs).toHaveLength(1)
    expect((await result).coverage.semantic).toBe(2)
    console.info('Embedding first-query diagnostic', JSON.stringify({ corpusEntries: entriesCount, maxEntries: productBatchSize,
      firstUsableResultMs: performance.now() - start, httpRequests: controlled.inputs.length,
      encodedInputs: controlled.inputs.flat().length, semanticCoverage: (await result).coverage.semantic }))
  } finally {
    clearTimeout(timer); controlled.release(); await result
  }
})

it('reports the complete explicit workload separately from the first query', async () => {
  const state = corpus(); const controlled = await fixture(state, false)
  const start = performance.now()
  await controlled.retrieval.query({ query, purpose: 'recall', eligible: state.entries }, new AbortController().signal)
  const firstUsableResultMs = performance.now() - start
  const settled = Promise.withResolvers<MemoryEmbeddingBuildStatus>()
  const builder = new MemorySemanticBuild(controlled.runtime, { current: () => state.entries, permitted: () => true,
    changed: () => { const status = builder.status(); if (status !== null && status.state !== 'running') settled.resolve(status) } })
  builds.push(builder)
  const preparationStarted = performance.now()
  const started = builder.start({ scope: { kind: 'personal' }, ifSettingsRevision: 0 })
  expect(started.ok).toBe(true)
  const complete = await settled.promise
  expect(complete).toMatchObject({ state: 'completed', total: 960, prepared: 960, remaining: 0 })
  expect(controlled.inputs).toHaveLength(121)
  expect(controlled.inputs.flat()).toHaveLength(961)
  console.info('Embedding cold-query diagnostic', JSON.stringify({ corpusEntries: entriesCount, maxEntries: productBatchSize,
    firstBatchReceivedMs: (controlled.timestamps[0] ?? start) - start, firstUsableResultMs,
    explicitPreparationMs: performance.now() - preparationStarted, httpRequests: controlled.inputs.length,
    encodedInputs: controlled.inputs.flat().length, semanticCoverage: complete.prepared }))
}, 30000)
