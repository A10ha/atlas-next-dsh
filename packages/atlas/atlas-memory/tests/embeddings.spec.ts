/** 向量协议、缓存失效及取消用真实回环服务验证，不访问外部模型。 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { MemoryEmbeddings, parseEmbeddingSettings } from '../src/embeddings.ts'
import { MemorySearchIndex } from '../src/search-index.ts'
import type { MemoryEmbeddingSettings, MemoryEntry } from '../src/types.ts'
import type { MemoryVectorCache } from '../src/retrieval-types.ts'

const servers: Server[] = []; const runtimes: MemoryEmbeddings[] = []
const indexes: MemorySearchIndex[] = []; const roots: string[] = []
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map(runtime => runtime.close()))
  for (const index of indexes.splice(0)) index.close()
  await Promise.all(servers.splice(0).map(async (server) => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
  }))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})
async function endpoint(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<string> {
  const server = createServer(handler); servers.push(server)
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing fixture address')
  return `http://127.0.0.1:${address.port}/embeddings`
}
function runtime(url: string, options: { timeoutMs?: number
  credential?: () => Promise<string | undefined>
  maxEntries?: number
  foregroundMaxEntries?: number
  requestDeadlineMs?: number
  maxConcurrentRequests?: number
  onCurrent?: () => void
  maxResponseBytes?: number
  persistent?: MemoryVectorCache } = {}) {
  let value: MemoryEmbeddingSettings = { enabled: true, endpoint: url, model: 'fixture', credentialRef: 'EMBEDDING_FIXTURE', minSimilarity: 0.5 }
  let revision = 0
  const versions = new Map<string, string>()
  const records = new Map<string, MemoryEntry>()
  const failures: string[] = []
  const instance = new MemoryEmbeddings({
    settings: () => value, metadata: () => ({ revision, writable: true }),
    configure: (next, _revision) => { value = next; revision++; return Promise.resolve() },
    credential: options.credential ?? (() => Promise.resolve('synthetic-embedding-key')),
    current: (id, version) => { options.onCurrent?.(); return versions.get(id) === version },
    currentEntry: id => records.get(id)?.version === versions.get(id) ? records.get(id) : undefined,
    report: (code) => { failures.push(code) },
  }, { timeoutMs: options.timeoutMs ?? 2000, maxResponseBytes: options.maxResponseBytes ?? 1024,
    maxEntries: options.maxEntries ?? 2, maxInputChars: 256,
    foregroundMaxEntries: options.foregroundMaxEntries ?? Math.max(0, (options.maxEntries ?? 2) - 1),
    requestDeadlineMs: options.requestDeadlineMs ?? 2000, maxConcurrentRequests: options.maxConcurrentRequests ?? 2 }, options.persistent)
  runtimes.push(instance)
  return { instance, versions, failures, setRawSettings: (next: MemoryEmbeddingSettings) => { value = next; revision++ },
    setCurrent: (entry: MemoryEntry) => { records.set(entry.id, entry); versions.set(entry.id, entry.version) } }
}
function fixtureEntry(): MemoryEntry {
  return {
    id: 'entry' as MemoryEntry['id'], kind: 'fact', title: 'target', text: 'target', source: { text: 'source', label: 'fixture' },
    scope: { kind: 'personal' }, revision: 1, version: 'v1', status: 'confirmed', enabled: true,
    history: [], entities: [], validations: [], reusedSessions: [], createdAt: 0, updatedAt: 0,
  }
}

it('sends no cold query without comparable allowed vectors when foreground document preparation is disabled', async () => {
  const inputs: string[][] = []
  const url = await endpoint((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input
      inputs.push(input)
      response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
    })
  })
  const { instance, setCurrent, versions } = runtime(url, { foregroundMaxEntries: 0 })
  const first = fixtureEntry(); const other = { ...first, id: 'other' as MemoryEntry['id'] }
  setCurrent(first); setCurrent(other)
  expect(await instance.rank([first], 'unprepared query', new AbortController().signal))
    .toEqual({ hits: [], covered: 0, total: 1, state: 'partial' })
  expect(inputs).toEqual([])
  expect(instance.status().state).toBe('idle')
  expect(await instance.prepare([first], new AbortController().signal)).toMatchObject({ covered: 1, total: 1 })
  expect(inputs).toHaveLength(1)
  expect(await instance.rank([other], 'another scope query', new AbortController().signal))
    .toEqual({ hits: [], covered: 0, total: 1, state: 'partial' })
  expect(inputs).toHaveLength(1)
  expect(await instance.rank([first], 'prepared query', new AbortController().signal))
    .toMatchObject({ hits: [{ id: first.id, score: 1 }], covered: 1, total: 1, state: 'complete' })
  expect(inputs).toEqual([[`${first.title}\n${first.text}`], ['prepared query']])
  await instance.rank([first], 'prepared query', new AbortController().signal)
  expect(inputs).toHaveLength(2)
  versions.delete(first.id)
  expect(await instance.rank([other], 'after forgetting query', new AbortController().signal))
    .toEqual({ hits: [], covered: 0, total: 1, state: 'partial' })
  expect(inputs).toHaveLength(2)
})

it.each(['not-a-url', 'http://example.com/embeddings', 'https://user:key@example.com/embeddings', 'https://example.com/embeddings?key=secret',
  'https://example.com/embeddings#secret', 'file:///embeddings'])('rejects unsafe embedding endpoint %s', (url) => {
  expect(() => parseEmbeddingSettings({ enabled: true, endpoint: url, model: 'fixture', credentialRef: '', minSimilarity: 0.5 })).toThrow()
})

it('reports fixed-text connection tests and rejects HTTP, invalid, oversized, and zero-vector responses', async () => {
  let mode = 'valid'
  const url = await endpoint((_request, response) => {
    if (mode === 'http') { response.writeHead(401); response.end('sensitive provider error'); return }
    response.end(mode === 'large' ? 'x'.repeat(2048) : mode === 'invalid' ? '{}' : JSON.stringify({
      data: [{ index: 0, embedding: mode === 'zero' ? [0, 0] : [3, 4] }],
    }))
  })
  const { instance } = runtime(url)
  expect(instance.status()).toMatchObject({ state: 'idle', checkedAt: null })
  expect(await instance.test()).toMatchObject({ state: 'ready', dimensions: 2 })
  for (const next of ['http', 'invalid', 'large', 'zero']) {
    mode = next
    expect(await instance.test()).toMatchObject({ state: 'failed', error: next === 'http' ? 'http' : 'invalid-response' })
    expect(JSON.stringify(instance.status())).not.toContain('sensitive provider error')
  }
  const missing = runtime(url, { credential: () => Promise.resolve(undefined) }).instance
  expect(await missing.test()).toMatchObject({ state: 'failed', error: 'missing-credential' })
})

it('refuses redirects before a credential or text reaches the target', async () => {
  let targetRequests = 0
  const target = await endpoint((_request, response) => { targetRequests++; response.end('{}') })
  const url = await endpoint((_request, response) => { response.writeHead(307, { Location: target }); response.end() })
  const { instance } = runtime(url)
  expect(await instance.test()).toMatchObject({ error: 'network' })
  expect(targetRequests).toBe(0)
})

it('cancels HTTP requests, enforces the deadline, and drains pending credential resolution on close', async () => {
  const entered = Promise.withResolvers<undefined>()
  const closed = Promise.withResolvers<undefined>()
  const url = await endpoint((_request, response) => { response.on('close', () => { closed.resolve(undefined) }); entered.resolve(undefined) })
  const { instance } = runtime(url)
  const pending = instance.test()
  await entered.promise
  expect(instance.status().state).toBe('loading')
  expect(instance.cancel()).toBe(true)
  expect(await pending).toMatchObject({ error: 'cancelled' })
  expect(instance.status()).toMatchObject({ state: 'idle', error: null, checkedAt: null, httpStatus: null, dimensions: null })
  await closed.promise
  expect(await runtime(url, { timeoutMs: 50 }).instance.test()).toMatchObject({ error: 'timeout' })
  const credential = Promise.withResolvers<string | undefined>()
  const resolving = Promise.withResolvers<undefined>()
  const deferred = runtime(url, { credential: () => { resolving.resolve(undefined); return credential.promise } }).instance
  const waiting = deferred.test()
  await resolving.promise
  await deferred.close()
  await waiting
  credential.resolve('late-secret')
  expect(deferred.status().cachedEntries).toBe(0)
})

it.each(['valid', 'http'] as const)('keeps the last %s connection facts when a later test is cancelled', async (initial) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  onTestFinished(() => { clock.mockRestore() })
  const entered = Promise.withResolvers<undefined>()
  let mode: 'valid' | 'http' | 'pending' = initial
  const url = await endpoint((_request, response) => {
    if (mode === 'pending') { entered.resolve(undefined); return }
    if (mode === 'http') { response.writeHead(503); response.end(); return }
    response.end(JSON.stringify({ data: [{ index: 0, embedding: [3, 4] }] }))
  })
  const { instance } = runtime(url)
  await instance.test()
  const observed = instance.status()
  expect(observed).toMatchObject({ checkedAt: 1000, error: initial === 'http' ? 'http' : null })
  mode = 'pending'
  const pending = instance.test()
  await entered.promise
  clock.mockReturnValue(2000)
  expect(instance.cancel()).toBe(true)
  expect(await pending).toMatchObject({ error: 'cancelled' })
  expect(instance.status()).toEqual(observed)
  mode = 'valid'
  expect(await instance.test()).toMatchObject({ state: 'ready', error: null, dimensions: 2, checkedAt: 2000 })
})

it('keeps the connection ready when its semantic preparation owner cancels and can prepare again', async () => {
  const entered = Promise.withResolvers<undefined>()
  let waiting = false
  const url = await endpoint((_request, response) => {
    if (waiting) { entered.resolve(undefined); return }
    response.end(JSON.stringify({ data: [{ index: 0, embedding: [3, 4] }] }))
  })
  const { instance, setCurrent } = runtime(url)
  await instance.test()
  const observed = instance.status()
  const entry = fixtureEntry(); setCurrent(entry)
  waiting = true
  const controller = new AbortController()
  const pending = instance.prepare([entry], controller.signal)
  await entered.promise
  controller.abort()
  expect(await pending).toEqual({ covered: 0, total: 1, state: 'partial' })
  expect(instance.status()).toEqual(observed)
  waiting = false
  expect(await instance.prepare([entry], new AbortController().signal)).toEqual({ covered: 1, total: 1, state: 'complete' })
})

it('does not cache a memory version invalidated while its vectors are in flight', async () => {
  const entered = Promise.withResolvers<undefined>()
  let reply: ServerResponse | undefined
  const url = await endpoint((_request, response) => { reply = response; entered.resolve(undefined) })
  const { instance, versions, setCurrent } = runtime(url)
  const entry = fixtureEntry()
  setCurrent(entry)
  const pending = instance.rank([entry], 'query', new AbortController().signal)
  await entered.promise
  versions.delete(entry.id)
  reply?.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [1, 0] }] }))
  expect((await pending).hits).toEqual([])
  expect(instance.status().cachedEntries).toBe(0)
})

it('reuses consecutive query vectors, clears them on model changes, and reports repeated automatic failure once', async () => {
  let requests = 0; let fail = false
  const url = await endpoint((request, response) => {
    requests++
    request.setEncoding('utf8')
    let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      if (fail) { response.writeHead(503); response.end(); return }
      const input = JSON.parse(body) as { input: string[] }
      response.end(JSON.stringify({ data: input.input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
    })
  })
  const { instance, setCurrent, failures } = runtime(url)
  const entry = fixtureEntry(); setCurrent(entry)
  const signal = new AbortController().signal
  expect((await instance.rank([entry], 'query', signal)).hits).toEqual([{ id: entry.id, score: 1 }])
  expect((await instance.rank([entry], 'query', signal)).hits).toEqual([{ id: entry.id, score: 1 }])
  expect(requests).toBe(1)
  const state = instance.status()
  await instance.configure({ ...state.value, model: 'another-model' }, state.revision)
  expect(instance.status().cachedEntries).toBe(0)
  expect((await instance.rank([entry], 'query', signal)).hits).toEqual([{ id: entry.id, score: 1 }])
  expect(requests).toBe(2)
  fail = true
  expect((await instance.rank([entry], 'new query', signal)).hits).toEqual([])
  expect((await instance.rank([entry], 'new query', signal)).hits).toEqual([])
  expect(failures).toEqual(['http'])
  expect(instance.status()).toMatchObject({ state: 'failed', error: 'http', httpStatus: 503 })
})

it('discards vectors from an endpoint changed during the request', async () => {
  const entered = Promise.withResolvers<undefined>()
  const url = await endpoint((_request, _response) => { entered.resolve(undefined) })
  const next = await endpoint((_request, response) => { response.end(JSON.stringify({ data: [
    { index: 0, embedding: [1, 0, 0] }, { index: 1, embedding: [1, 0, 0] },
  ] })) })
  const { instance, setCurrent } = runtime(url)
  const entry = fixtureEntry(); setCurrent(entry)
  const signal = new AbortController().signal
  const pending = instance.rank([entry], 'query', signal)
  await entered.promise
  const state = instance.status()
  await instance.configure({ ...state.value, endpoint: next, model: 'next' }, state.revision)
  expect((await pending).hits).toEqual([])
  expect(instance.status()).toMatchObject({ state: 'idle', cachedEntries: 0, dimensions: null })
  expect((await instance.rank([entry], 'query', signal)).hits).toEqual([{ id: entry.id, score: 1 }])
  expect(instance.status()).toMatchObject({ state: 'ready', cachedEntries: 1, dimensions: 3 })
})

it('keeps foreground work bounded and explicitly prepares every allowed record beyond 128 and 1000', async () => {
  const inputs: string[][] = []
  const url = await endpoint((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input
      inputs.push(input)
      response.end(JSON.stringify({ data: input.map((text, index) => ({ index,
        embedding: text === 'meaning-only-query' || text.includes('earlier-support') ? [1, 0] : [0, 1] })) }))
    })
  })
  const { instance, setCurrent } = runtime(url, { maxEntries: 128, maxResponseBytes: 65536 })
  const entries = Array.from({ length: 1001 }, (_, index) => ({ ...fixtureEntry(), id: `allowed-${index}` as MemoryEntry['id'],
    title: `记录${index}`, text: index === 1000 ? 'earlier-support' : `unrelated-${index}` }))
  for (const entry of entries) setCurrent(entry)
  const signal = new AbortController().signal
  expect(await instance.rank(entries, 'meaning-only-query', signal)).toEqual({ hits: [], covered: 127, total: 1001, state: 'partial' })
  expect(inputs).toHaveLength(1)
  while (instance.coverage(entries).covered < entries.length) await instance.prepare(entries, signal)
  expect(inputs.every(input => input.length <= 128)).toBe(true)
  expect(inputs.flat()).toHaveLength(1002)
  expect(instance.coverage(entries)).toEqual({ covered: 1001, total: 1001, state: 'complete' })
  const before = inputs.length
  expect((await instance.rank(entries, 'meaning-only-query', signal)).hits).toEqual([{ id: entries[1000]!.id, score: 1 }])
  expect(inputs).toHaveLength(before)
})

it('uses a persisted record vector after reopening while keeping queries out of the file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-vector-cache-')); roots.push(root)
  const file = join(root, 'cache.sqlite'); let requestInputs = 0
  const url = await endpoint((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input
      requestInputs += input.length
      response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
    })
  })
  const firstIndex = new MemorySearchIndex(file); indexes.push(firstIndex)
  const first = runtime(url, { persistent: firstIndex }); const entry = fixtureEntry()
  first.setCurrent(entry)
  expect((await first.instance.rank([entry], 'first synthetic query', new AbortController().signal)).hits).toEqual([{ id: entry.id, score: 1 }])
  expect(requestInputs).toBe(2)
  await first.instance.close(); firstIndex.close()
  const secondIndex = new MemorySearchIndex(file); indexes.push(secondIndex)
  const second = runtime(url, { persistent: secondIndex }); second.setCurrent(entry)
  const snapshot = { revision: 1, entries: [entry], entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} } }
  expect(second.instance.inspectCoverage(snapshot, entry.scope)).toEqual({ covered: 1, total: 1 })
  const revised = { ...entry, text: 'Updated after preparation', version: 'v2' }
  expect(second.instance.inspectCoverage({ ...snapshot, entries: [revised] }, entry.scope)).toEqual({ covered: 0, total: 1 })
  expect(second.instance.inspectCoverage({ ...snapshot, entries: [{ ...entry, enabled: false }] }, entry.scope))
    .toEqual({ covered: 0, total: 0 })
  expect(requestInputs).toBe(2)
  expect((await second.instance.rank([entry], 'second synthetic query', new AbortController().signal)).hits).toEqual([{ id: entry.id, score: 1 }])
  expect(requestInputs).toBe(3)
  expect(second.instance.status().cachedEntries).toBe(1)
  const stored = await readFile(file)
  expect(stored.includes(Buffer.from('first synthetic query'))).toBe(false)
  expect(stored.includes(Buffer.from('synthetic-embedding-key'))).toBe(false)
  second.versions.delete(entry.id); second.instance.prune()
  expect(secondIndex.count()).toBe(0)
})

it('keeps the query vector local while another overlapping cold query completes first', async () => {
  const entered = Promise.withResolvers<undefined>(); let northReply: ServerResponse | undefined
  const url = await endpoint((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input
      const text = input[0]!
      if (text === 'north-query') { northReply = response; entered.resolve(undefined); return }
      response.end(JSON.stringify({ data: input.map((_item, index) => ({ index, embedding: [0, 1] })) }))
    })
  })
  const { instance, setCurrent } = runtime(url)
  const north = { ...fixtureEntry(), id: 'north' as MemoryEntry['id'], title: 'axis-north', text: 'axis-north' }
  const east = { ...fixtureEntry(), id: 'east' as MemoryEntry['id'], title: 'axis-east', text: 'axis-east' }
  setCurrent(north); setCurrent(east)
  const pending = instance.rank([north], 'north-query', new AbortController().signal)
  await entered.promise
  expect((await instance.rank([east], 'east-query', new AbortController().signal)).hits).toEqual([{ id: east.id, score: 1 }])
  northReply?.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [1, 0] }] }))
  expect((await pending).hits).toEqual([{ id: north.id, score: 1 }])
})

it('reuses a representation across metadata versions and re-encodes changed text or scope without reviving forgotten IDs', async () => {
  const inputs: string[][] = []
  const url = await endpoint((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input; inputs.push(input)
      response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
    })
  })
  const value = runtime(url); const original = fixtureEntry(); value.setCurrent(original)
  const signal = new AbortController().signal
  await value.instance.rank([original], 'query', signal)
  const metadata = { ...original, version: 'metadata-v2' }; value.setCurrent(metadata); value.instance.prune()
  expect((await value.instance.rank([metadata], 'query', signal)).hits).toEqual([{ id: original.id, score: 1 }])
  expect(inputs).toHaveLength(1)
  const changed = { ...metadata, version: 'text-v3', text: 'Changed actual text' }; value.setCurrent(changed)
  await value.instance.rank([changed], 'query', signal)
  const moved = { ...changed, version: 'scope-v4', scope: { kind: 'project' as const, key: '/synthetic/project' } }
  value.setCurrent(moved); await value.instance.rank([moved], 'query', signal)
  expect(inputs.map(input => input.length)).toEqual([2, 1, 1])
  value.versions.delete(original.id); value.instance.prune()
  expect(await value.instance.rank([moved], 'query', signal)).toMatchObject({ hits: [], covered: 0 })
  expect(inputs).toHaveLength(3)
})

it('returns usable cached scores after a new preparation fails and preserves them across caller cancellation', async () => {
  let fail = false; let requests = 0
  const url = await endpoint((request, response) => {
    requests++; request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      if (fail) { response.writeHead(503); response.end(); return }
      const input = (JSON.parse(body) as { input: string[] }).input
      response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
    })
  })
  const value = runtime(url); const first = fixtureEntry(); value.setCurrent(first)
  const signal = new AbortController().signal
  await value.instance.rank([first], 'query', signal)
  const second = { ...first, id: 'second' as MemoryEntry['id'] }; value.setCurrent(second); fail = true
  expect(await value.instance.rank([first, second], 'query', signal)).toEqual({ hits: [{ id: first.id, score: 1 }],
    covered: 1, total: 2, state: 'failed' })
  const cancelled = new AbortController(); cancelled.abort()
  expect((await value.instance.rank([first], 'query', cancelled.signal)).hits).toEqual([])
  expect(await value.instance.prepare([first], cancelled.signal)).toMatchObject({ covered: 1 })
  await value.instance.rank([], 'query', signal); await value.instance.rank([first], '', signal)
  expect(requests).toBe(2)
  expect(value.instance.cancel()).toBe(false)
  await value.instance.close()
  expect((await value.instance.rank([first], 'query', signal)).hits).toEqual([])
  expect(await value.instance.prepare([first], signal)).toMatchObject({ covered: 0 })
  expect((await value.instance.test()).cachedEntries).toBe(0)
  value.instance.prune(); expect(value.instance.status().cachedEntries).toBe(0)
})

it('releases a queued request slot after the current HTTP completes', async () => {
  const entered = Promise.withResolvers<undefined>(); let firstResponse: ServerResponse | undefined; let requests = 0
  const url = await endpoint((_request, response) => {
    requests++
    if (requests === 1) { firstResponse = response; entered.resolve(undefined); return }
    response.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }))
  })
  const value = runtime(url, { maxConcurrentRequests: 1 })
  const first = value.instance.test(); await entered.promise
  const second = value.instance.test(); await Promise.resolve()
  expect(requests).toBe(1)
  firstResponse?.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }))
  expect(await first).toMatchObject({ dimensions: 2, error: null }); expect(await second).toMatchObject({ state: 'ready' })
  expect(requests).toBe(2)
})

it('rejects absent, malformed, overflowing and dimension-changing provider vectors', async () => {
  let mode = 'valid'
  const url = await endpoint((_request, response) => {
    if (mode === 'absent') { response.writeHead(204); response.end(); return }
    if (mode === 'utf8') { response.end(Buffer.from([255])); return }
    response.end(JSON.stringify({ data: [{ index: 0, embedding: mode === 'overflow' ? [Number.MAX_VALUE, Number.MAX_VALUE] :
      mode === 'dimensions' ? [1, 0, 0] : [1, 0] }] }))
  })
  const value = runtime(url)
  expect(await value.instance.test()).toMatchObject({ state: 'ready' })
  for (const next of ['absent', 'utf8', 'overflow', 'dimensions']) {
    mode = next; expect(await value.instance.test()).toMatchObject({ error: 'invalid-response' })
  }
  await value.instance.configure({ ...value.instance.status().value, enabled: false, endpoint: '', model: '' }, 0)
  expect(await value.instance.test()).toMatchObject({ state: 'unconfigured' })
  const entry = fixtureEntry(); value.setCurrent(entry)
  expect(await value.instance.rank([entry], 'query', new AbortController().signal)).toEqual({ hits: [], covered: 0, total: 1, state: 'disabled' })
  await value.instance.close()
  expect(value.instance.coverage([entry]).state).toBe('disabled')
  expect((await value.instance.test()).cachedEntries).toBe(0)
})

it('discards an in-flight response after a volatile setting changes before status is read', async () => {
  const entered = Promise.withResolvers<undefined>(); let reply: ServerResponse | undefined
  const url = await endpoint((_request, response) => { reply = response; entered.resolve(undefined) })
  const value = runtime(url); const entry = fixtureEntry(); value.setCurrent(entry)
  const pending = value.instance.rank([entry], 'query', new AbortController().signal)
  await entered.promise; value.setRawSettings({ ...value.instance.status().value, model: 'other-model' })
  reply?.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [1, 0] }] }))
  expect((await pending).hits).toEqual([]); expect(value.instance.status().cachedEntries).toBe(0)
})

it('ranks all cached records beyond the foreground budget and makes no preparation request for complete coverage', async () => {
  let requests = 0
  const url = await endpoint((request, response) => {
    requests++; request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input
      response.end(JSON.stringify({ data: input.map((text, index) => ({ index,
        embedding: text.includes('middle') ? [4, 3] : text.includes('lower') ? [3, 4] : [1, 0] })) }))
    })
  })
  const value = runtime(url); const entries = ['lower', 'target', 'middle'].map(title => ({ ...fixtureEntry(),
    id: title as MemoryEntry['id'], title, text: title }))
  for (const entry of entries) value.setCurrent(entry)
  const signal = new AbortController().signal
  while (value.instance.coverage(entries).covered < entries.length) await value.instance.prepare(entries, signal)
  const result = await value.instance.rank(entries, 'query', signal)
  expect(result.hits.map(hit => hit.id)).toEqual(['target', 'middle', 'lower'])
  const before = requests
  expect(await value.instance.prepare(entries, signal)).toMatchObject({ covered: 3, state: 'complete' })
  expect(await value.instance.prepare([], signal)).toMatchObject({ covered: 0, total: 0 })
  expect(requests).toBe(before)
})

it('supports legacy version-only caches and ignores cached vectors with incompatible dimensions', async () => {
  const original = fixtureEntry(); const second = { ...original, id: 'second' as MemoryEntry['id'] }
  let requests = 0
  const url = await endpoint((request, response) => {
    requests++; request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input
      response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
    })
  })
  const legacy: MemoryVectorCache = {
    read: (_key, id) => id === original.id ? { dimensions: 2, vector: [1, 0] } : { dimensions: 3, vector: [1, 0, 0] },
    write: () => {}, count: () => 1, clear: () => {},
    prune: (current) => { current(original.id, original.version) },
  }
  const value = runtime(url, { persistent: legacy }); value.setCurrent(original); value.setCurrent(second)
  expect((await value.instance.rank([original], 'query', new AbortController().signal)).hits).toEqual([{ id: original.id, score: 1 }])
  expect(requests).toBe(1)
  expect((await value.instance.rank([second], 'query', new AbortController().signal)).hits).toEqual([{ id: second.id, score: 1 }])
  expect(requests).toBe(2)
})

it('does not send HTTP after cancellation during current-record or credential resolution', async () => {
  let requests = 0
  const url = await endpoint((_request, response) => { requests++; response.end('{}') })
  const controller = new AbortController()
  const current = runtime(url, { onCurrent: () => { controller.abort() } }); const entry = fixtureEntry(); current.setCurrent(entry)
  expect((await current.instance.rank([entry], 'query', controller.signal)).hits).toEqual([])
  let cancel = (): void => {}
  const credential = runtime(url, { credential: () => { cancel(); return Promise.resolve('late-secret') } })
  cancel = () => { credential.instance.cancel() }
  expect(await credential.instance.test()).toMatchObject({ error: 'cancelled' })
  expect(requests).toBe(0)
})

it('keeps shared record preparation alive when a waiter cancels and avoids a duplicate request after it succeeds', async () => {
  const entered = Promise.withResolvers<undefined>(); let response: ServerResponse | undefined; let requests = 0
  const url = await endpoint((_request, reply) => { requests++; response = reply; entered.resolve(undefined) })
  const value = runtime(url); const entry = fixtureEntry(); value.setCurrent(entry)
  const owner = value.instance.prepare([entry], new AbortController().signal); await entered.promise
  const controller = new AbortController(); const cancelled = value.instance.prepare([entry], controller.signal)
  controller.abort(); expect(await cancelled).toMatchObject({ covered: 0 })
  const shared = value.instance.prepare([entry], new AbortController().signal)
  response?.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }))
  expect(await owner).toMatchObject({ covered: 1 }); expect(await shared).toMatchObject({ covered: 1 })
  expect(requests).toBe(1)
})

it('contains a shared preparation rejection without duplicating its HTTP or retaining an unsettled waiter', async () => {
  const entered = Promise.withResolvers<undefined>(); let response: ServerResponse | undefined
  const url = await endpoint((_request, reply) => { response = reply; entered.resolve(undefined) })
  const failure = new Error('Synthetic persistent cache write failed')
  const persistent: MemoryVectorCache = { read: () => undefined, write: () => { throw failure },
    count: () => 0, clear: () => {}, prune: () => {} }
  const value = runtime(url, { persistent }); const entry = fixtureEntry(); value.setCurrent(entry)
  const owner = value.instance.prepare([entry], new AbortController().signal)
  const ownerFailed = expect(owner).rejects.toBe(failure)
  await entered.promise
  const shared = value.instance.prepare([entry], new AbortController().signal)
  const sharedFailed = expect(shared).rejects.toBe(failure)
  response?.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }))
  await Promise.all([ownerFailed, sharedFailed]); await value.instance.close()
})
