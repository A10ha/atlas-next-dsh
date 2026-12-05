import { createUserMessage } from '@deepseek-ai/dsh-llm'
/**
 * Keyless real-Loader-path smoke for the combined SQLite session-query service.
 *
 * @module @deepseek-ai/dsh-session-query-sqlite/tests/load-path
 */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import SessionStore, { SessionSeq, SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SqliteSessionQueryEngine, * as queryModule from '@deepseek-ai/dsh-session-query-sqlite'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const temporaryDirectories: string[] = []

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true })
  }
})

async function temporaryPath(name: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-session-search-loader-'))
  temporaryDirectories.push(directory)
  return join(directory, name)
}

describe('dsh-session-query-sqlite real Loader path', () => {
  it('opens and searches both released v0 child descriptor generations without publishing a new log', async () => {
    const root = await temporaryPath('sessions')
    const ctx = new Context()
    try {
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(SessionStore)
      await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
      await ctx.plugin(SqliteSessionQueryEngine, { path: await temporaryPath('search.db') })
      const parent = await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id: SessionId('parent'), createdAt: 1, isSeeded: false })
      await parent.close()
      const ids = [SessionId('child-1'), SessionId('child-2')]
      for (const [i, id] of ids.entries()) {
        const dir = join(root, '_no-cwd', id)
        const version = i + 1
        const data = { version, provider: 'spawn', label: id, ...(version === 2 ? { mode: 'continuable' } : {}) }
        const log = [
          { type: 'session', version: 0, id, createdAt: 2, parentSession: 'parent', origin: 'subagent', delegationDepth: 1 },
          { type: 'subagent/descriptor', seq: 0, time: 2, data },
          { type: 'turn/start', seq: 1, time: 3, data: { turn: 1 } },
          { type: 'step/start', seq: 2, time: 4, data: { turn: 1, step: 1 } },
          { type: 'user/message', seq: 3, time: 5, surfaceOp: 'append',
            data: createUserMessage({ content: [{ type: 'text', text: `旧会话检索 ${id}` }], source: { kind: 'user' } }) },
          { type: 'step/end', seq: 4, time: 6, data: { turn: 1, step: 1 } },
          { type: 'turn/end', seq: 5, time: 7, data: { turn: 1, reason: { kind: 'completed' } } },
        ].map(row => JSON.stringify(row)).join('\n') + '\n'
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'session.jsonl'), log)
        const reader = await ctx.sessionPersistence.open(id, 'read')
        try {
          expect((await reader.read()).events[0]).toMatchObject({ type: 'subagent/descriptor', data })
        } finally { await reader.close() }
        expect(await readFile(join(dir, 'session.jsonl'), 'utf8')).toBe(log)
      }
      const results = await ctx.sessionQuery.searchMessages({ query: '旧会话检索', role: 'user', kind: 'text', limit: 10 })
      expect(results.items.map(item => item.sessionId).sort()).toEqual(ids)
      for (const id of ids) expect(await readdir(join(root, '_no-cwd', id))).toEqual(['session.jsonl'])
    } finally { await ctx.fiber.dispose() }
  })

  it('unwraps, mounts, and searches the real persistence backend', async () => {
    const persistenceRoot = await temporaryPath('canonical')
    const searchPath = await temporaryPath('derived.db')
    const ctx = new Context()
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SessionStore)
    const persistence = await ctx.plugin(JsonlSessionPersistence, {
      root: persistenceRoot,
      compression: 'none',
    })

    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(queryModule) as Parameters<Context['plugin']>[0]
    expect(unwrapped).toBe(SqliteSessionQueryEngine)
    const query = await ctx.plugin(unwrapped, { path: searchPath })

    const id = SessionId('loader-path')
    const writer = await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 10, isSeeded: false })
    await writer.append([{
      type: 'user/message',
      seq: SessionSeq(0),
      time: 10,
      data: createUserMessage({
        content: [{ type: 'text', text: 'real Loader needle' }], source: { kind: 'user' },
      }),
      surfaceOp: 'append',
    }])
    await writer.close()

    await expect(ctx.sessionQuery.searchSessions({ query: 'Loader needle' }))
      .resolves.toMatchObject({ items: [{ header: { id }, persisted: true, live: false }] })
    await expect(ctx.sessionQuery.listSessions())
      .resolves.toMatchObject([{ header: { id }, persisted: true, live: false }])
    await query.dispose()
    await persistence.dispose()
  })
})
