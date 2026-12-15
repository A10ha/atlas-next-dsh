/** 正式 Host 组合的分类自动应用、来源核对及原生模型请求取消。 */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { AtlasEntityClassificationId, EntityClassificationStatus, MemoryEntityType, MemoryScope } from '../src/types.ts'
import { boot, contexts, freshRoot, unwrap, type ControlledProvider } from './harness.ts'

const personal = { kind: 'personal' as const }
const output = '{"entity_type":"project","support":"supported","evidence":1}'
const id = (name: string): AtlasEntityClassificationId => brandString<AtlasEntityClassificationId>(name)

async function make(ctx: Context, name: string, source: string, scope: MemoryScope = personal,
  type: MemoryEntityType = 'unclassified') {
  const entity = unwrap(await ctx.atlasMemory.entity({ name, scope, type, aliases: [] }))
  const entry = source ? unwrap(await ctx.atlasMemory.create({ title: name, kind: 'fact', scope, candidate: false,
    text: source, source: { text: source, label: '合成分类依据' }, entities: [entity.id] })) : null
  const current = ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)!
  return { entity: current, entry, request: { id: entity.id, ifRevision: current.revision ?? 1, scope, provider: 'controlled' } }
}
async function waitStatus(ctx: Context, predicate: (value: EntityClassificationStatus) => boolean): Promise<EntityClassificationStatus> {
  const current = ctx.atlasMemory.entityClassificationStatus()
  if (current && predicate(current)) return current
  return new Promise((resolve) => {
    const stop = ctx.on('atlas-memory/entity-classification-changed', () => {
      const value = ctx.atlasMemory.entityClassificationStatus()
      if (value && predicate(value)) { stop(); resolve(value) }
    })
  })
}
function gate(ctx: Context, provider: ControlledProvider, holdAbort = false) {
  const calls: { request: GenerateOptions
    signal: AbortSignal
    aborted: boolean
    settled: boolean
    release(value: string): void }[] = []
  const listeners = new Set<() => void>()
  let closing = false
  const notify = (): void => { for (const listener of listeners) listener() }
  const mocked = vi.spyOn(provider, 'stream').mockImplementation(async function* (request): AsyncIterable<StreamChunk> {
    const signal = request.signal
    if (!signal) throw new Error('分类请求缺少原生取消信号')
    const pending = Promise.withResolvers<string>()
    const call = { request, signal, aborted: false, settled: false, release: pending.resolve }
    calls.push(call)
    const abort = (): void => {
      call.aborted = true; notify()
      if (!holdAbort) pending.reject(new Error('合成模型已取消'))
    }
    signal.addEventListener('abort', abort, { once: true }); notify()
    if (closing) pending.resolve(output)
    try {
      const text = await pending.promise
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } finally { signal.removeEventListener('abort', abort); call.settled = true; notify() }
  })
  const wait = async (predicate: () => boolean): Promise<void> => {
    if (predicate()) return
    await new Promise<void>((resolve) => { const listener = (): void => {
      if (predicate()) { listeners.delete(listener); resolve() }
    }; listeners.add(listener) })
  }
  return { calls, waitCalls: (count: number) => wait(() => calls.length >= count),
    waitAborted: (count: number) => wait(() => calls.filter(call => call.aborted).length >= count),
    close: async () => {
      const task = ctx.atlasMemory.entityClassificationStatus()
      const stopping = task ? ctx.atlasMemory.controlEntityClassification({ id: task.id, action: 'stop' }) : Promise.resolve()
      closing = true; for (const call of calls) call.release(output)
      await stopping; mocked.mockRestore()
    },
  }
}

it('automatically persists supported types without a page and leaves manual, unsupported and other-scope entities unchanged', async () => {
  const root = await freshRoot(); const { ctx, provider } = await boot(root)
  const supported = await make(ctx, '青溪', '青溪是一个为期六周的档案修缮项目。')
  const unsupported = await make(ctx, '无来源', '')
  const manual = await make(ctx, '手动工具', '手动工具是一个修缮项目。', personal, 'tool')
  const outside = await make(ctx, '范围之外', '范围之外是一个修缮项目。', { kind: 'project', key: '/synthetic/other' })
  provider.classificationOutput = output
  expect(ctx.atlasMemory.entityClassificationStatus()).toBeNull()
  unwrap(ctx.atlasMemory.startEntityClassification({ id: id('automatic'), scope: personal, provider: 'controlled' }))
  const completed = await waitStatus(ctx, value => value.state === 'completed')
  expect(completed).toMatchObject({ total: 2, done: 2, applied: 1, skipped: 1, failed: 0, inFlight: 0 })
  const entries = ctx.atlasMemory.catalog().entities
  expect(entries.find(value => value.id === supported.entity.id))
    .toMatchObject({ type: 'project', evidence: [{ memoryId: supported.entry!.id, revision: 1, type: 'project' }] })
  expect(entries.find(value => value.id === unsupported.entity.id)?.type).toBe('unclassified')
  expect(entries.find(value => value.id === manual.entity.id)?.type).toBe('tool')
  expect(entries.find(value => value.id === outside.entity.id)?.type).toBe('unclassified')
  expect(provider.requests).toHaveLength(1)
  expect(provider.requests[0]!.model).toBe('deepseek-flash')
  expect(JSON.stringify(provider.requests[0]!.messages)).not.toContain('范围之外')
  expect(ctx.agents.list()).toEqual([])
  await ctx.fiber.dispose(); contexts.splice(contexts.indexOf(ctx), 1)
  const restarted = await boot(root)
  expect(restarted.ctx.atlasMemory.catalog().entities.find(value => value.id === supported.entity.id)?.type).toBe('project')
  expect(restarted.ctx.atlasMemory.entityClassificationStatus()).toBeNull()
  expect(restarted.provider.requests).toEqual([])
})

it('rejects changed evidence and preserves a manual classification made while inference is pending', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const first = await make(ctx, '山亭', '山亭是一个为期三个月的项目。')
  const second = await make(ctx, '北野', '北野是一个为期三个月的项目。')
  const held = gate(ctx, provider)
  try {
    unwrap(ctx.atlasMemory.startEntityClassification({ id: id('evidence-conflict'), scope: personal, provider: 'controlled' }))
    await held.waitCalls(2)
    unwrap(await ctx.atlasMemory.edit({ id: first.entry!.id, ifVersion: first.entry!.version, action: 'revise',
      text: '山亭是新命名的指南。', source: { text: '山亭是新命名的指南。', label: '合成勘误' } }))
    const current = ctx.atlasMemory.catalog().entities.find(value => value.id === second.entity.id)!
    unwrap(await ctx.atlasMemory.entityCommand({ id: current.id, ifRevision: current.revision ?? 1,
      action: 'revise', name: current.name, type: 'person', aliases: [], description: '本人手动维护' }))
    for (const call of held.calls) call.release(output)
    expect(await waitStatus(ctx, value => value.state === 'failed'))
      .toMatchObject({ total: 2, done: 2, applied: 0, failed: 2, error: 'conflict' })
    const graph = unwrap(ctx.atlasMemory.graph({ scope: personal, includeCandidates: false }))
    expect(graph.entities.find(value => value.id === first.entity.id)?.type).toBe('unclassified')
    expect(graph.entities.find(value => value.id === second.entity.id)?.type).toBe('person')
  } finally { await held.close() }
})

it('keeps a model abstention unclassified and counts it as reviewed without a failed or applied type', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const record = await make(ctx, '无明确定义', '索引只提到无明确定义，没有说明具体对象。')
  provider.classificationOutput = '{"entity_type":"abstain","support":"abstain","evidence":null}'
  unwrap(ctx.atlasMemory.startEntityClassification({ id: id('abstention'), scope: personal, provider: 'controlled' }))
  expect(await waitStatus(ctx, value => value.state === 'completed'))
    .toMatchObject({ total: 1, done: 1, applied: 0, skipped: 1, failed: 0 })
  expect(ctx.atlasMemory.catalog().entities.find(value => value.id === record.entity.id)?.type).toBe('unclassified')
  expect(provider.requests).toHaveLength(1)
  expect(ctx.agents.list()).toEqual([])
})

it('pauses actual native requests and resumes only the remaining entities after the observer disconnects', async () => {
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { entityClassificationConcurrency: 2 })
  const records = []
  for (let index = 0; index < 4; index++) records.push(await make(ctx, `项目${index}`, `项目${index}是六周的修缮项目。`))
  const held = gate(ctx, provider)
  const observer = new AbortController()
  const stream = ctx.atlasMemory.watchEntityClassification(observer.signal)[Symbol.asyncIterator]()
  try {
    expect((await stream.next()).value).toBeNull()
    unwrap(ctx.atlasMemory.startEntityClassification({ id: id('pause-resume'), scope: personal, provider: 'controlled' }))
    await held.waitCalls(2)
    expect(ctx.agents.list().filter(value => ctx.atlasMemory.isEntityClassificationSession(value.id))).toHaveLength(2)
    held.calls[0]!.release(output); await held.waitCalls(3)
    expect(unwrap(await ctx.atlasMemory.controlEntityClassification({ id: id('pause-resume'), action: 'pause' })))
      .toMatchObject({ state: 'paused', done: 1, applied: 1, failed: 0, inFlight: 0 })
    expect(held.calls.slice(1).every(call => call.aborted && call.settled)).toBe(true)
    expect(ctx.agents.list()).toEqual([])
    observer.abort(); expect((await stream.next()).done).toBe(true)
    unwrap(await ctx.atlasMemory.controlEntityClassification({ id: id('pause-resume'), action: 'resume' }))
    await held.waitCalls(5)
    for (let index = 3; index < 6; index++) { await held.waitCalls(index + 1); held.calls[index]!.release(output) }
    expect(await waitStatus(ctx, value => value.state === 'completed')).toMatchObject({ total: 4, done: 4, applied: 4 })
    expect(ctx.atlasMemory.catalog().entities.filter(value => value.type === 'project')).toHaveLength(4)
    const firstSource = records.find(row => JSON.stringify(held.calls[0]?.request.messages).includes(row.entry!.id))?.entry?.id
    if (!firstSource) throw new Error('第一个完成的请求没有包含待分类来源')
    expect(held.calls.filter(call => JSON.stringify(call.request.messages).includes(firstSource))).toHaveLength(1)
    expect(ctx.agents.list()).toEqual([])
  } finally { observer.abort(); await held.close(); await stream.return?.() }
})

it('stops real native sessions to quiescence and does not apply valid model text delivered after cancellation', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  await make(ctx, '迟到一', '迟到一是六周的修缮项目。')
  await make(ctx, '迟到二', '迟到二是六周的修缮项目。')
  const held = gate(ctx, provider, true)
  try {
    unwrap(ctx.atlasMemory.startEntityClassification({ id: id('stop-late'), scope: personal, provider: 'controlled' }))
    await held.waitCalls(2)
    let stopped = false
    const stopping = ctx.atlasMemory.controlEntityClassification({ id: id('stop-late'), action: 'stop' })
      .then((result) => { stopped = true; return result })
    await held.waitAborted(2)
    expect(stopped).toBe(false)
    expect(ctx.atlasMemory.entityClassificationStatus()?.state).toBe('stopping')
    for (const call of held.calls) call.release(output)
    expect(unwrap(await stopping)).toMatchObject({ state: 'stopped', applied: 0, done: 0, inFlight: 0 })
    expect(ctx.atlasMemory.catalog().entities.every(value => value.type === 'unclassified')).toBe(true)
    expect(ctx.agents.list()).toEqual([])
  } finally { await held.close() }
})

it.each(['legacy-first', 'task-first'] as const)('isolates cancellation from a matching legacy request when started %s', async (order) => {
  const { ctx, provider } = await boot(await freshRoot())
  const record = await make(ctx, '独立请求', '独立请求是六周的修缮项目。')
  const held = gate(ctx, provider)
  try {
    const beginTask = () => unwrap(ctx.atlasMemory.startEntityClassification({ id: id(order), scope: personal, provider: 'controlled' }))
    const legacy = order === 'legacy-first' ? ctx.atlasMemory.classifyEntity(record.request) : null
    if (order === 'task-first') beginTask()
    await held.waitCalls(1)
    const pendingLegacy = legacy ?? ctx.atlasMemory.classifyEntity(record.request)
    if (order === 'legacy-first') beginTask()
    await held.waitCalls(2)
    unwrap(await ctx.atlasMemory.controlEntityClassification({ id: id(order), action: 'pause' }))
    const legacyIndex = order === 'legacy-first' ? 0 : 1
    const taskIndex = 1 - legacyIndex
    expect(held.calls[taskIndex]!.aborted).toBe(true)
    expect(held.calls[legacyIndex]!.aborted).toBe(false)
    held.calls[legacyIndex]!.release(output)
    expect(unwrap(await pendingLegacy)).toMatchObject({ id: record.entity.id, type: 'project' })
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === record.entity.id)?.type).toBe('unclassified')
    expect(ctx.atlasMemory.entityClassificationStatus()?.state).toBe('paused')
    expect(ctx.agents.list()).toEqual([])
  } finally { await held.close() }
})
