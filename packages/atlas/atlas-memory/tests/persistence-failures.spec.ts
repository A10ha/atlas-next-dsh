/** 在实际 JSON 存储的文件提交处注入 I/O 故障，验证事务与后续重试。 */
import { afterEach, expect, it, vi } from 'vitest'
import { boot, freshRoot, remember } from './harness.ts'

const faults = vi.hoisted(() => ({ rename: false }))
afterEach(() => { faults.rename = false })
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, rename: async (...args: Parameters<typeof fs.rename>) => {
    if (faults.rename) { faults.rename = false; throw new Error('controlled memory commit failure') }
    return fs.rename(...args)
  } }
})

it('preserves the previous knowledge after a failed commit and permits an independent later write', async () => {
  const { ctx } = await boot(await freshRoot())
  const before = ctx.atlasMemory.exportBackup()
  faults.rename = true
  await expect(remember(ctx, '不得部分提交的知识')).rejects.toThrow('controlled memory commit failure')
  expect(faults.rename).toBe(false)
  expect(ctx.atlasMemory.exportBackup()).toBe(before)
  await remember(ctx, '后续完整提交的知识')
  expect(ctx.atlasMemory.catalog().entries.map(value => value.text)).toEqual(['后续完整提交的知识'])
})

it('keeps failed restore data out of the live domain and allows the same document to be retried', async () => {
  const source = await boot(await freshRoot()); await remember(source.ctx, '恢复来源')
  const document = source.ctx.atlasMemory.exportBackup()
  const { ctx } = await boot(await freshRoot())
  faults.rename = true
  await expect(ctx.atlasMemory.restoreBackup(document)).rejects.toThrow('controlled memory commit failure')
  expect(ctx.atlasMemory.catalog().entries).toEqual([])
  await ctx.atlasMemory.restoreBackup(document)
  expect(ctx.atlasMemory.catalog().entries.map(value => value.text)).toEqual(['恢复来源'])
  expect(faults.rename).toBe(false)
})

it('contains an observer failure after a committed write without turning the operation into an unknown outcome', async () => {
  const { ctx } = await boot(await freshRoot())
  const observed = Promise.withResolvers<undefined>()
  const stop = ctx.on('atlas-memory/changed', () => { observed.resolve(undefined); throw new Error('controlled observer failure') })
  const item = await remember(ctx, '已经持久提交')
  await observed.promise
  expect(ctx.atlasMemory.catalog().entries[0]?.id).toBe(item.id)
  stop()
})
