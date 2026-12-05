/** 原生配置、范围许可与小状态订阅通过实际服务组合验收。 */
import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, contexts, freshRoot, memoryContext, remember, run, servers, unwrap } from './harness.ts'
import type { AtlasEmbeddingIndexId, MemoryEmbeddingBuildStatus, MemoryEmbeddingSettings, MemoryScope } from '../src/types.ts'

async function fixture(options: { holdAfter?: number; credentialRef?: string; credentialValue?: string } = {}) {
  const root = await freshRoot(); const inputs: string[][] = []; const responses: ServerResponse[] = []
  const authorization: (string | undefined)[] = []; const probes: string[][] = []
  const listeners = new Set<() => void>(); let holdAfter = options.holdAfter ?? Infinity
  const reply = (response: ServerResponse, input: string[]): void => {
    response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
  }
  const server = createServer((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = z.object({ input: z.array(z.string()) }).parse(JSON.parse(body)).input
      if (input.length === 1 && input[0] === 'Atlas embedding connection test') {
        probes.push(input); reply(response, input); return
      }
      inputs.push(input); responses.push(response); authorization.push(request.headers.authorization)
      for (const notify of listeners) notify()
      if (inputs.length <= holdAfter) reply(response, input)
    })
  })
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing integration fixture address')
  await writeFile(join(root, 'credentials.yml'), options.credentialRef !== undefined && options.credentialValue !== undefined
    ? `version: 1\nrefs:\n  ${options.credentialRef}: ${options.credentialValue}\n` : 'version: 1\nrefs: {}\n', { mode: 0o600 })
  const settings: MemoryEmbeddingSettings = { enabled: true, endpoint: `http://127.0.0.1:${address.port}/embeddings`,
    model: 'integration-fixture', credentialRef: options.credentialRef ?? '', minSimilarity: 0.5 }
  const overrides = { indexPath: join(root, 'vectors.sqlite'), embeddingMaxEntries: 2,
    embeddingForegroundMaxEntries: 1, embeddingRequestDeadlineMs: 2000 }
  const { ctx, provider } = await boot(root, false, 'root-native', 64, settings, overrides)
  return { ctx, provider, root, settings, overrides, inputs, responses, authorization, probes,
    release: () => { holdAfter = Infinity; for (const [index, response] of responses.entries()) {
      if (!response.writableEnded && !response.destroyed) reply(response, inputs[index]!)
    } },
    waitRequests: async (count: number): Promise<void> => {
      if (inputs.length >= count) return
      await new Promise<void>((resolve) => { const notify = (): void => {
        if (inputs.length >= count) { listeners.delete(notify); resolve() }
      }; listeners.add(notify) })
    },
  }
}
async function nextState(stream: AsyncIterator<MemoryEmbeddingBuildStatus | null>,
  predicate: (value: MemoryEmbeddingBuildStatus) => boolean): Promise<MemoryEmbeddingBuildStatus> {
  while (true) {
    const next = await stream.next()
    if (next.done) throw new Error('Index subscription ended before the expected state')
    if (next.value !== null && predicate(next.value)) return next.value
  }
}
const personal: MemoryScope = { kind: 'personal' }

it('exposes unavailable and invalid requests without starting work and closes empty subscriptions', async () => {
  const { ctx } = await boot(await freshRoot())
  const unknown = brandString<AtlasEmbeddingIndexId>('unknown')
  expect(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: 0 })).toEqual({ ok: false, code: 'source-unavailable' })
  expect(ctx.atlasMemory.cancelEmbeddingIndex({ id: unknown })).toEqual({ ok: false, code: 'source-unavailable' })
  expect(ctx.atlasMemory.cancelEmbeddingIndex({ id: brandString<AtlasEmbeddingIndexId>(' ') })).toEqual({ ok: false, code: 'invalid' })
  expect(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: -1 })).toEqual({ ok: false, code: 'invalid' })
  expect(ctx.atlasMemory.startEmbeddingIndex({ scope: { kind: 'project', key: 'relative' }, ifSettingsRevision: 0 }))
    .toEqual({ ok: false, code: 'invalid' })
  const invalid = { scope: personal, ifSettingsRevision: 0, extra: true }
  expect(ctx.atlasMemory.startEmbeddingIndex(invalid)).toEqual({ ok: false, code: 'invalid' })
  expect(ctx.atlasMemory.embeddingIndexStatus()).toBeNull()
  const controller = new AbortController(); const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)[Symbol.asyncIterator]()
  expect(await stream.next()).toMatchObject({ done: false, value: null })
  const waiting = stream.next(); controller.abort(); expect((await waiting).done).toBe(true)
  const cancelled = new AbortController(); cancelled.abort()
  expect((await ctx.atlasMemory.watchEmbeddingIndex(cancelled.signal)[Symbol.asyncIterator]().next()).done).toBe(true)
})

it('streams progress and cancellation, resumes the scope cache gap and retains no task state in the knowledge backup', async () => {
  const value = await fixture({ holdAfter: 1 }); const { ctx } = value
  for (const name of ['PERSONAL_FIRST', 'PERSONAL_SECOND', 'PERSONAL_THIRD']) await remember(ctx, name)
  await remember(ctx, 'PROJECT_PRIVATE', { scope: { kind: 'project', key: join(value.root, 'other-project') } })
  await remember(ctx, 'CANDIDATE_PRIVATE', { candidate: true })
  const before = ctx.atlasMemory.exportBackup()
  const controller = new AbortController(); const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)[Symbol.asyncIterator]()
  try {
    expect((await stream.next()).value).toBeNull()
    const update = stream.next()
    const started = unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal,
      ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    expect((await update).value).toMatchObject({ id: started.id, state: 'running' })
    await value.waitRequests(2)
    const closed = once(value.responses[1]!, 'close')
    expect(unwrap(ctx.atlasMemory.cancelEmbeddingIndex({ id: started.id }))).toMatchObject({ state: 'cancelled', prepared: 2, remaining: 1 })
    await closed
    expect(await nextState(stream, status => status.state === 'cancelled')).toMatchObject({ id: started.id })
    value.release()
    const resumed = unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal,
      ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    expect(await nextState(stream, status => status.id === resumed.id && status.state === 'completed')).toMatchObject({ prepared: 3, remaining: 0 })
    expect(value.inputs.map(input => input.length)).toEqual([2, 1, 1])
    expect(value.inputs.flat().join('\n')).not.toContain('PRIVATE')
    expect(ctx.atlasMemory.exportBackup()).toBe(before)
  } finally { controller.abort(); await stream.return?.() }
})

it('reuses a persisted representation after a metadata-only version update and deletes the forgotten ID binding', async () => {
  const value = await fixture(); let ctx = value.ctx
  let record = await remember(ctx, 'METADATA_REUSE_RECORD')
  const controller = new AbortController(); const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)[Symbol.asyncIterator]()
  await stream.next()
  ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision })
  await nextState(stream, status => status.state === 'completed')
  controller.abort(); await stream.return?.()
  unwrap(await ctx.atlasMemory.entityCommand({ action: 'references', memoryId: record.id, ifVersion: record.version, entities: [] }))
  record = ctx.atlasMemory.catalog().entries.find(entry => entry.id === record.id)!
  await ctx.fiber.dispose(); contexts.splice(contexts.indexOf(ctx), 1)
  const restored = await boot(value.root, false, 'root-native', 64, value.settings, value.overrides); ctx = restored.ctx
  expect(unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision })))
    .toMatchObject({ state: 'completed', total: 1, prepared: 1, remaining: 0 })
  expect(value.inputs).toHaveLength(1)
  await expect.poll(() => value.probes.length).toBe(2)
  unwrap(await ctx.atlasMemory.edit({ id: record.id, ifVersion: record.version, action: 'forget' }))
  expect(ctx.atlasMemory.embeddingStatus().cachedEntries).toBe(0)
  expect(ctx.atlasMemory.exportBackup()).not.toContain('METADATA_REUSE_RECORD')
  expect(unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision })))
    .toMatchObject({ state: 'completed', total: 0, prepared: 0 })
})

it.each(['global', 'session', 'temporary'] as const)('stops in-flight preparation when %s recall permission is revoked', async (permission) => {
  const value = await fixture({ holdAfter: 0 }); const { ctx } = value
  const sessionId = SessionId('index-session')
  const scope: MemoryScope = permission === 'global' ? personal : { kind: 'session', key: sessionId }
  const record = await remember(ctx, 'RETAINED_PERMISSION_RECORD', { scope })
  unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
  await value.waitRequests(1); const closed = once(value.responses[0]!, 'close')
  const state = ctx.atlasMemory.catalog()
  if (permission === 'temporary') unwrap(await ctx.atlasMemory.temporarySession({ sessionId, temporary: true,
    ifPolicyRevision: state.governance.policyRevision }))
  else unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls,
    recall: permission !== 'global', sessions: permission === 'session' ? { ...state.controls.sessions,
      [sessionId]: { recall: false, capture: true } } : state.controls.sessions } }))
  await closed
  expect(ctx.atlasMemory.embeddingIndexStatus()).toMatchObject({ state: 'interrupted', error: 'permission-denied' })
  expect(ctx.atlasMemory.startEmbeddingIndex({ scope, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    .toEqual({ ok: false, code: 'permission-denied' })
  expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === record.id)?.text).toBe('RETAINED_PERMISSION_RECORD')
  if (permission === 'session') expect(ctx.atlasMemory.catalog().controls.recall).toBe(true)
})

it('disposes and reattaches the settings dependency without leaking work or automatically restarting an index', async () => {
  const value = await fixture({ holdAfter: 0 }); const { ctx } = value
  await remember(ctx, 'DEPENDENCY_RECORD')
  unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
  await value.waitRequests(1); const closed = once(value.responses[0]!, 'close')
  const credential = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:credentials')!
  await credential.update({ disabled: true }); await ctx.loader.await(); await closed
  expect(ctx.atlasMemory.embeddingIndexStatus()).toBeNull()
  expect(ctx.atlasMemory.embeddingStatus().state).toBe('unavailable')
  value.release(); await credential.update({ disabled: false }); await ctx.loader.await()
  expect(ctx.atlasMemory.embeddingIndexStatus()).toBeNull(); expect(value.inputs).toHaveLength(1)
  const controller = new AbortController(); const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)[Symbol.asyncIterator]()
  try {
    await stream.next()
    unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    expect(await nextState(stream, status => status.state === 'completed')).toMatchObject({ prepared: 1 })
  } finally { controller.abort(); await stream.return?.() }
})

it('contains observer failures and closes a waiting status stream with the service lifetime', async () => {
  const value = await fixture(); const { ctx } = value
  await remember(ctx, 'OBSERVER_RECORD')
  const stop = ctx.on('atlas-memory/embedding-index-changed', () => { throw new Error('synthetic observer failure') })
  const controller = new AbortController(); const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)[Symbol.asyncIterator]()
  try {
    await stream.next()
    unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    expect(await nextState(stream, status => status.state === 'completed')).toMatchObject({ prepared: 1 })
    stop()
    const waiting = stream.next(); await ctx.fiber.dispose(); contexts.splice(contexts.indexOf(ctx), 1)
    if (!(await waiting).done) expect((await stream.next()).done).toBe(true)
  } finally { stop(); controller.abort(); await stream.return?.() }
})

it.each(['present', 'missing'] as const)('uses the native %s credential reference and retains lexical recall on semantic failure', async (mode) => {
  const value = await fixture(mode === 'present' ? { credentialRef: 'ATLAS_SYNTHETIC_VECTOR_TOKEN', credentialValue: 'synthetic-key' } :
    { credentialRef: 'ATLAS_SYNTHETIC_MISSING_VECTOR_TOKEN' })
  const record = await remember(value.ctx, '周报在每周四提交')
  value.provider.command = { action: 'search', query: '周报提交时间' }
  const owner = await value.ctx.agents.create({ sessionId: SessionId(`credential-${mode}`),
    agentOptions: { provider: 'controlled', model: 'test' } })
  try {
    await run(owner.agent, '请查询周报的提交安排')
    expect(memoryContext(value.provider.requests[0]).join('\n')).toContain(record.text)
    if (mode === 'present') {
      expect(value.inputs.length).toBeGreaterThan(0)
      expect(value.authorization.every(header => header === 'Bearer synthetic-key')).toBe(true)
      expect(value.ctx.atlasMemory.embeddingStatus()).toMatchObject({ state: 'ready', error: null, cachedEntries: 1 })
    } else {
      expect(value.inputs).toEqual([])
      expect(value.ctx.atlasMemory.embeddingStatus()).toMatchObject({ state: 'failed', error: 'missing-credential', cachedEntries: 0 })
    }
  } finally { await owner.dispose() }
})
