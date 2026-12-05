/** 同步重入卸载排空已捕获的复用记账，完成后不再接收新上下文事件。 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, remember, unwrap } from './harness.ts'

it('drains captured method reuse during reentrant disposal and refuses later context records', async () => {
  const root = await freshRoot(); const { ctx } = await boot(root)
  const memory = ctx.atlasMemory
  let method = await remember(ctx, '同步卸载期间不得新增记账的方法', { kind: 'method' })
  unwrap(await memory.validate({ id: method.id, ifVersion: method.version, provider: 'controlled', model: 'test',
    prompt: '独立验证', expected: 'PROBE_PASS' }))
  await expect.poll(() => memory.catalog().entries.find(entry => entry.id === method.id)?.validations[0]?.status).toBe('passed')
  method = memory.catalog().entries.find(entry => entry.id === method.id)!
  method = unwrap(await memory.edit({ id: method.id, ifVersion: method.version, action: 'confirm' }))
  const session = ctx.sessions.create(SessionId('reentrant-memory-disposal'))
  const plugin = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:memory')
  if (plugin?.fiber === undefined) throw new Error('Missing actual memory plugin fiber')
  const fiber = plugin.fiber
  const path = join(root, 'storage', 'atlas_memory.json'); const before = await readFile(path, 'utf8')
  const committed: string[] = []; let disposalStarted = false; let unloading = Promise.resolve()
  const observed = ctx.on('atlas-memory/changed', () => {
    if (disposalStarted) committed.push(memory.exportBackup())
  })
  const stop = ctx.on('session/event', (current, event) => {
    if (current.id !== session.id || event.type !== 'user/message' || event.data.source.kind !== 'atlas-memory') return
    disposalStarted = true
    unloading = Promise.resolve(fiber.dispose())
  }, { prepend: true })
  try {
    session.append('user/message', createUserMessage({ source: { kind: 'atlas-memory',
      revision: memory.catalog().revision, entryIds: [method.id] }, content: [{ type: 'text', text: method.text }] }),
    { surfaceOp: 'append' })
    expect(disposalStarted).toBe(true)
    await unloading
    expect(ctx.get('atlasMemory')).toBeUndefined()
    expect(committed).toHaveLength(1)
    expect(committed[0]).toContain('"reusedSessions":["reentrant-memory-disposal"]')
    const drained = await readFile(path, 'utf8')
    expect(drained).not.toBe(before)
    const late = ctx.sessions.create(SessionId('after-reentrant-memory-disposal'))
    late.append('user/message', createUserMessage({ source: { kind: 'atlas-memory', revision: 1, entryIds: [method.id] },
      content: [{ type: 'text', text: method.text }] }), { surfaceOp: 'append' })
    await ctx.sessions.flush(late)
    expect(committed).toHaveLength(1)
    expect(await readFile(path, 'utf8')).toBe(drained)
    await plugin.update({ disabled: true }); await ctx.loader.await()
    await plugin.update({ disabled: false }); await ctx.loader.await()
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.reusedSessions).toEqual([session.id])
  } finally { stop(); observed(); await unloading }
})
