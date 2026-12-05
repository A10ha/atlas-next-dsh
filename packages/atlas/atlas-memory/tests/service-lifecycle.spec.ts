/** 对外 API 在初始化前与实例释放后明确拒绝新工作。 */
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import AtlasMemory from '../src/index.ts'
import type { AtlasMemoryId, AtlasPreparationId } from '../src/types.ts'
import { boot, contexts, freshRoot } from './harness.ts'

it('reports unavailable reads before the service owns its storage and retrieval resources', () => {
  const ctx = new Context(); contexts.push(ctx)
  const memory = new AtlasMemory(ctx, { maxRecallEntries: 4, maxRecallChars: 1024, validationTimeoutMs: 100 })
  expect(() => memory.catalog()).toThrow('not ready')
  expect(() => memory.retrievalStatus()).toThrow('not ready')
})

it('ends streams and refuses writes and preparation after the owning service is disposed', async () => {
  const { ctx } = await boot(await freshRoot())
  const memory = ctx.atlasMemory
  await ctx.fiber.dispose()
  await expect(memory.create({ kind: 'fact', scope: { kind: 'personal' }, title: '迟到', text: '不能写入',
    source: { label: '合成来源', text: '已经释放' }, candidate: false })).rejects.toThrow('disposing')
  await expect(memory.restoreBackup('{}')).rejects.toThrow('disposing')
  expect(await memory.prepareMethod({ id: brandString<AtlasMemoryId>('late'), ifVersion: null,
    preparationId: brandString<AtlasPreparationId>('late-prepare'), instruction: '分类', scope: { kind: 'personal' },
    provider: 'controlled', model: 'test' })).toEqual({ ok: false, code: 'cancelled' })
  expect(await memory.watchCatalog(new AbortController().signal)[Symbol.asyncIterator]().next()).toEqual({ value: undefined, done: true })
})
