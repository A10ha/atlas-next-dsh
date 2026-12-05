/** 方法生成和独立验证的失败、并发修订与遗忘通过原生生命周期验收。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, remember, unwrap } from './harness.ts'
import type { AtlasMemoryId, AtlasPreparationId, MethodPrepareRequest } from '../src/types.ts'

function request(): MethodPrepareRequest {
  return { id: brandString<AtlasMemoryId>('prepared-method'), ifVersion: null,
    preparationId: brandString<AtlasPreparationId>('prepare'), instruction: '将状态码分类为 JSON', scope: { kind: 'personal' },
    provider: 'controlled', model: 'test' }
}

it('rejects oversized or unfinished generated methods and missing providers without saving a candidate', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  provider.preparationOutput = JSON.stringify({ kind: 'json', title: '分类', purpose: 'a'.repeat(32000), steps: ['b'.repeat(32000)],
    boundaries: [], task: '分类408', expectedJson: '{}' })
  expect(await ctx.atlasMemory.prepareMethod(request())).toEqual({ ok: false, code: 'preparation-failed' })
  provider.preparationOutput = undefined
  expect(await ctx.atlasMemory.prepareMethod({ ...request(), instruction: 'MAX_TOKENS_PROBE' })).toEqual({ ok: false, code: 'preparation-failed' })
  expect(await ctx.atlasMemory.prepareMethod({ ...request(), provider: 'unregistered-provider' }))
    .toEqual({ ok: false, code: 'preparation-failed' })
  expect(ctx.atlasMemory.catalog().entries).toEqual([])
})

it('shares an identical in-flight preparation but refuses conflicting reuse of its identity', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const command = { ...request(), instruction: 'HANG_PROBE' }
  const pending = ctx.atlasMemory.prepareMethod(command)
  expect(ctx.atlasMemory.prepareMethod(command)).toBe(pending)
  expect(await ctx.atlasMemory.prepareMethod({ ...command, instruction: '不同请求' })).toEqual({ ok: false, code: 'conflict' })
  await expect.poll(() => provider.requests.length).toBe(1)
  const other = ctx.sessions.create(SessionId('unrelated-preparation-events'))
  other.append('turn/start', { turn: 1 }); other.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  expect(await ctx.atlasMemory.cancelPreparation({ preparationId: command.preparationId })).toBe(true)
  expect(await pending).toEqual({ ok: false, code: 'cancelled' })
})

it('revises an existing method with history and refuses another preparation after its observed version changes', async () => {
  const { ctx } = await boot(await freshRoot())
  let method = await remember(ctx, '原方法', { kind: 'method', scope: { kind: 'project', key: '/synthetic-project' } })
  const input = { ...request(), id: method.id, ifVersion: method.version, scope: method.scope }
  method = unwrap(await ctx.atlasMemory.prepareMethod(input))
  expect(method.revision).toBe(2); expect(method.history[0]?.text).toBe('原方法')
  expect(method.methodPlan?.instruction).toBe(input.instruction)
  expect(await ctx.atlasMemory.prepareMethod({ ...input, preparationId: brandString<AtlasPreparationId>('another') }))
    .toEqual({ ok: false, code: 'conflict' })
})

it('rechecks the observed version after asynchronous Agent creation and preserves the newer revision', async () => {
  const { ctx } = await boot(await freshRoot())
  let method = await remember(ctx, '原方法', { kind: 'method' })
  const entered = Promise.withResolvers<undefined>(); const released = Promise.withResolvers<undefined>()
  const stop = ctx.on('agent/created', async () => { entered.resolve(undefined); await released.promise })
  const pending = ctx.atlasMemory.prepareMethod({ ...request(), id: method.id, ifVersion: method.version })
  try {
    await entered.promise
    method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'revise',
      text: '并发保留的新方法', source: { text: '本人新指令', label: '新来源' } }))
  } finally { released.resolve(undefined); stop() }
  expect(await pending).toEqual({ ok: false, code: 'conflict' })
  expect(ctx.atlasMemory.catalog().entries[0]?.text).toBe('并发保留的新方法')
})

it('records failed validation for an unavailable provider and never restores cleared probes after forgetting', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  let method = await remember(ctx, '可复用方法', { kind: 'method' })
  method = unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version, provider: 'unregistered-provider',
    model: 'test', prompt: '独立问题', expected: '答案' }))
  await expect.poll(() => ctx.atlasMemory.catalog().entries[0]?.validations.at(-1)?.status).toBe('failed')
  method = ctx.atlasMemory.catalog().entries[0]!
  method = unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version, provider: 'controlled',
    model: 'test', prompt: 'HANG_PROBE', expected: '不会返回' }))
  await expect.poll(() => provider.requests.some(value => JSON.stringify(value.messages).includes('HANG_PROBE'))).toBe(true)
  const other = ctx.sessions.create(SessionId('unrelated-validation-events'))
  other.append('turn/start', { turn: 1 }); other.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const validation = method.validations.at(-1)!
  const current = ctx.atlasMemory.catalog().entries[0]!
  unwrap(await ctx.atlasMemory.edit({ id: current.id, ifVersion: current.version, action: 'forget' }))
  await expect.poll(() => ctx.atlasMemory.cancelValidation({ id: validation.id })).toBe(false)
  expect(ctx.atlasMemory.catalog().entries[0]).toMatchObject({ status: 'forgotten', text: '', validations: [] })
})

it('cancels an in-flight preparation for a forgotten method without rebuilding its body', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const method = await remember(ctx, '不得恢复的旧方法', { kind: 'method' })
  const pending = ctx.atlasMemory.prepareMethod({ ...request(), id: method.id, ifVersion: method.version, instruction: 'HANG_PROBE' })
  await expect.poll(() => provider.requests.length).toBe(1)
  unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'forget' }))
  expect(await pending).toEqual({ ok: false, code: 'cancelled' })
  expect(ctx.atlasMemory.catalog().entries[0]).toMatchObject({ status: 'forgotten', text: '', history: [] })
})

it('owns preparation and validation deadlines without waiting indefinitely for a provider', async () => {
  const { ctx } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { validationTimeoutMs: 100 })
  expect(await ctx.atlasMemory.prepareMethod({ ...request(), instruction: 'HANG_PROBE' })).toEqual({ ok: false, code: 'cancelled' })
  const method = await remember(ctx, '候选方法', { kind: 'method' })
  unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version, provider: 'controlled', model: 'test',
    prompt: 'HANG_PROBE', expected: '不会完成' }))
  await expect.poll(() => ctx.atlasMemory.catalog().entries[0]?.validations[0]?.status).toBe('interrupted')
})

it('drains a running validation before domain shutdown and persists interruption for cold recovery', async () => {
  const root = await freshRoot(); const { ctx, provider } = await boot(root)
  const method = await remember(ctx, '候选方法', { kind: 'method' })
  unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version, provider: 'controlled', model: 'test',
    prompt: 'HANG_PROBE', expected: '不会完成' }))
  await expect.poll(() => provider.requests.length).toBe(1)
  await ctx.fiber.dispose()
  const recovered = await boot(root)
  expect(recovered.ctx.atlasMemory.catalog().entries[0]?.validations[0]?.status).toBe('interrupted')
  expect(recovered.provider.requests).toEqual([])
})

it('contains a failing native Agent creation listener for both preparation and validation', async () => {
  const { ctx } = await boot(await freshRoot())
  const stop = ctx.on('agent/created', () => { throw new Error('受控的原生创建失败') })
  try {
    expect(await ctx.atlasMemory.prepareMethod(request())).toEqual({ ok: false, code: 'preparation-failed' })
    const method = await remember(ctx, '候选检查方法', { kind: 'method' })
    unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version, provider: 'controlled', model: 'test',
      prompt: '独立问题', expected: '没有生成结果' }))
    await expect.poll(() => ctx.atlasMemory.catalog().entries[0]?.validations[0]?.status).toBe('failed')
    expect(ctx.atlasMemory.catalog().entries[0]?.validations[0]?.output).toBe('')
  } finally { stop() }
})

it('does not save a completed preparation cancelled by its native Agent disposal observer', async () => {
  const { ctx } = await boot(await freshRoot())
  const input = request()
  let cancellation: Promise<boolean> | undefined
  const stop = ctx.on('agent/disposed', () => {
    cancellation = ctx.atlasMemory.cancelPreparation({ preparationId: input.preparationId })
  })
  try {
    expect(await ctx.atlasMemory.prepareMethod(input)).toEqual({ ok: false, code: 'cancelled' })
    expect(await cancellation).toBe(true)
    expect(ctx.atlasMemory.catalog().entries).toEqual([])
  } finally { stop() }
})
