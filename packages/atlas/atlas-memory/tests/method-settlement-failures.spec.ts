/** 真实 JSON 提交失败不发布方法结算结果，队列、重试和冷恢复仍可继续。 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, remember, unwrap } from './harness.ts'
import type { AtlasMemoryId, AtlasPreparationId, MemoryEntry, MethodPrepareRequest } from '../src/types.ts'

const faults = vi.hoisted(() => ({ armed: false, failed: 0 }))
afterEach(() => { faults.armed = false; faults.failed = 0 })
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const path = await import('node:path')
  return { ...fs, rename: async (...args: Parameters<typeof fs.rename>) => {
    if (faults.armed && path.basename(String(args[1])) === 'atlas_memory.json') {
      faults.armed = false; faults.failed++
      throw new Error('controlled method settlement commit failure')
    }
    return fs.rename(...args)
  } }
})

function preparation(): MethodPrepareRequest {
  return { id: brandString<AtlasMemoryId>('settlement-method'), ifVersion: null,
    preparationId: brandString<AtlasPreparationId>('settlement-preparation'), scope: { kind: 'personal' },
    instruction: '将输入状态分类为严格 JSON', provider: 'controlled', model: 'test' }
}
async function passed(ctx: Context, id: AtlasMemoryId): Promise<MemoryEntry> {
  const controller = new AbortController()
  try {
    for await (const _revision of ctx.atlasMemory.watchCatalog(controller.signal)) {
      const entry = ctx.atlasMemory.catalog().entries.find(value => value.id === id)
      if (entry?.validations.at(-1)?.status === 'passed') return entry
    }
    throw new Error('Validation subscription ended before settlement')
  } finally { controller.abort() }
}
function recall(ctx: Context, session: Session, entry: MemoryEntry): void {
  session.append('user/message', createUserMessage({ source: { kind: 'atlas-memory',
    revision: ctx.atlasMemory.catalog().revision, entryIds: [entry.id] },
  content: [{ type: 'text', text: entry.text }] }), { surfaceOp: 'append' })
}

it('does not publish a generated method when settlement rename fails and retries the same preparation identity', async () => {
  const root = await freshRoot(); const { ctx } = await boot(root)
  await remember(ctx, '提交前保留的事实')
  const path = join(root, 'storage', 'atlas_memory.json')
  const before = ctx.atlasMemory.exportBackup(); const disk = await readFile(path, 'utf8')
  const request = preparation()
  faults.armed = true
  await expect(ctx.atlasMemory.prepareMethod(request)).rejects.toThrow('controlled method settlement commit failure')
  expect(faults.failed).toBe(1)
  expect(ctx.atlasMemory.exportBackup()).toBe(before)
  expect(await readFile(path, 'utf8')).toBe(disk)
  expect(await ctx.atlasMemory.cancelPreparation({ preparationId: request.preparationId })).toBe(false)
  const saved = unwrap(await ctx.atlasMemory.prepareMethod(request))
  expect(saved).toMatchObject({ id: request.id, revision: 1, methodPlan: { preparationId: request.preparationId } })
  await ctx.fiber.dispose()
  const recovered = await boot(root)
  expect(recovered.ctx.atlasMemory.catalog().entries.find(entry => entry.id === request.id)?.methodPlan?.preparationId)
    .toBe(request.preparationId)
})

it('leaves a failed validation settlement running on disk and recovers it before a successful later validation', async () => {
  const root = await freshRoot(); const { ctx } = await boot(root)
  const method = await remember(ctx, '独立检查方法', { kind: 'method' })
  const entered = Promise.withResolvers<undefined>(); const released = Promise.withResolvers<undefined>()
  const stop = ctx.on('agent/created', async () => { entered.resolve(undefined); await released.promise })
  try {
    const running = unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version,
      provider: 'controlled', model: 'test', prompt: '独立问题', expected: 'PROBE_PASS' }))
    await entered.promise
    const path = join(root, 'storage', 'atlas_memory.json')
    const before = ctx.atlasMemory.exportBackup(); const disk = await readFile(path, 'utf8')
    faults.armed = true; released.resolve(undefined); stop()
    await expect.poll(() => faults.failed).toBe(1)
    expect(await ctx.atlasMemory.edit({ id: method.id, ifVersion: 'unobserved-version', action: 'disable' }))
      .toEqual({ ok: false, code: 'conflict' })
    expect(ctx.atlasMemory.exportBackup()).toBe(before)
    expect(await readFile(path, 'utf8')).toBe(disk)
    await remember(ctx, '验证结算失败后仍可提交的独立事实')
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.validations)
      .toEqual(running.validations)
    await ctx.fiber.dispose()
    const recovered = await boot(root)
    const interrupted = recovered.ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)!
    expect(interrupted.validations).toMatchObject([{ status: 'interrupted', output: '' }])
    unwrap(await recovered.ctx.atlasMemory.validate({ id: method.id, ifVersion: interrupted.version,
      provider: 'controlled', model: 'test', prompt: '再次独立检查', expected: 'PROBE_PASS' }))
    expect((await passed(recovered.ctx, method.id)).validations.map(value => value.status)).toEqual(['interrupted', 'passed'])
  } finally { released.resolve(undefined); stop() }
})

it('retries failed method reuse accounting once and stops observing context records after plugin unload', async () => {
  const root = await freshRoot(); const { ctx } = await boot(root)
  let method = await remember(ctx, '可复用的独立检查方法', { kind: 'method' })
  unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version,
    provider: 'controlled', model: 'test', prompt: '独立问题', expected: 'PROBE_PASS' }))
  method = await passed(ctx, method.id)
  method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'confirm' }))
  const session = ctx.sessions.create(SessionId('failed-method-reuse'))
  const path = join(root, 'storage', 'atlas_memory.json')
  const disk = await readFile(path, 'utf8'); const before = ctx.atlasMemory.exportBackup()
  faults.armed = true; recall(ctx, session, method)
  await expect.poll(() => faults.failed).toBe(1)
  expect(await ctx.atlasMemory.edit({ id: method.id, ifVersion: 'unobserved-version', action: 'disable' }))
    .toEqual({ ok: false, code: 'conflict' })
  expect(ctx.atlasMemory.exportBackup()).toBe(before)
  expect(await readFile(path, 'utf8')).toBe(disk)
  recall(ctx, session, method)
  await expect.poll(() => ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.reusedSessions)
    .toEqual([session.id])
  recall(ctx, session, method)
  await remember(ctx, '复用结算队列仍可提交')
  expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.reusedSessions).toEqual([session.id])
  const unloaded = ctx.sessions.create(SessionId('after-memory-unload'))
  const plugin = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:memory')!
  await plugin.update({ disabled: true }); await ctx.loader.await()
  const committed = await readFile(path, 'utf8')
  unloaded.append('user/message', createUserMessage({ source: { kind: 'atlas-memory', revision: 1, entryIds: [method.id] },
    content: [{ type: 'text', text: method.text }] }), { surfaceOp: 'append' })
  await ctx.sessions.flush(unloaded)
  expect(await readFile(path, 'utf8')).toBe(committed)
  await plugin.update({ disabled: false }); await ctx.loader.await()
  expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.reusedSessions).toEqual([session.id])
})
