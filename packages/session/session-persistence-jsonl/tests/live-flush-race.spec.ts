/** 空缓冲排空尚未settle时的新输入必须被后续flush涵盖，不能等待后台定时器。 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import * as Persistence from '../src/index.ts'
import { JsonlSessionHandle } from '../src/storage.ts'
const contexts: Context[] = []; const roots: string[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
it.each(['none', 'zstd'] as const)('flush covers routed input appended while an earlier empty drain is settling (%s)', async (compression) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-live-flush-')); roots.push(root)
  const ctx = new Context(); contexts.push(ctx)
  await ctx.plugin(Sessions); await ctx.plugin(Persistence, { root, compression })
  const session = ctx.sessions.prepare(SessionId('empty-drain-race'))
  const writer = await ctx.sessionPersistence.create(session.header)
  ctx.effect(() => ctx.sessions.enter(session))
  ctx.sessions.announce(session)
  if (!(writer instanceof JsonlSessionHandle)) throw new Error('未获得原生JSONL写入句柄')
  vi.useFakeTimers()
  try {
    const empty = writer.drainLive()
    session.append('turn/start', { turn: 1 })
    const requested = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Durable input' }],
      source: { kind: 'user' } }), { surfaceOp: 'append' })
    // 同步追加保证处于空drain已启动、其finally尚未运行的窗口，后台时钟保持静止。
    await Promise.all([empty, ctx.sessions.flush(session)])
    const reader = await ctx.sessionPersistence.open(session.id, 'read')
    try { expect((await reader.read(requested.seq, 1)).events).toEqual([requested]) }
    finally { await reader.close() }
    await writer.close()
  } finally { vi.useRealTimers() }
})
