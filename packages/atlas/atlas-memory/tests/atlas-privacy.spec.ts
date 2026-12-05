/** 真实 bundle 请求行经 Loader 运行，并在隔离 HTTP 端捕获历史上传行为。 */
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include, { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import * as DeepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import DeepSeekExtensions from '@deepseek-ai/dsh-deepseek-llm-api-extensions'
import * as SessionLog from '@deepseek-ai/dsh-session-log-deepseek'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import { expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import type {} from '../src/index.ts'

it.each([false, true])('executes shipped request rows with Atlas privacy %s without uploading withdrawn memory', async (atlas) => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-request-privacy-'))
  const ctx = new Context()
  const server = await startMockLlmServer({ sequence: ['success'] })
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() }
    finally { await server.close(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) }
  })
  vi.stubEnv('DEEPSEEK_API_KEY', 'atlas-synthetic-local-only')
  const patches = (await Promise.all(['base', 'web-app', ...(atlas ? ['atlas-app'] : [])].map(async (bundle) => {
    const directory = new URL(`../../../bundle/${bundle}/`, import.meta.url)
    const manifest = z.object({ dsh: z.object({ bundle: z.object({ patch: z.union([z.string(), z.array(z.string())]) }) }) })
      .parse(JSON.parse(await readFile(new URL('package.json', directory), 'utf8')))
    const files = typeof manifest.dsh.bundle.patch === 'string' ? [manifest.dsh.bundle.patch] : manifest.dsh.bundle.patch
    return files.flatMap(file => loadOverlayPatches('atlas-request-privacy', fileURLToPath(new URL(file, directory))))
  }))).flat()
  const composition = applyEntryPatches([], patches, (message) => { throw new Error(message) })
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', LlmRuntime],
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-llm-deepseek-api-key', DeepSeek],
    ['@deepseek-ai/dsh-deepseek-llm-api-extensions', DeepSeekExtensions],
    ['@deepseek-ai/dsh-session-log-deepseek', SessionLog],
  ])
  // 只运行完整产品组合中承担该请求和上传的原始行，不启动桌面或其他领域。
  const requestRows = composition.filter(row => modules.has(row.name))
  expect(requestRows).toHaveLength(modules.size)
  const configured = applyEntryPatches(requestRows, [{ id: 'llm-deepseek', config: { baseURL: server.baseURL } }], (message) => { throw new Error(message) })
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify(configured))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const nativeBuiltinLoader = ctx.loader.internal
  if (nativeBuiltinLoader === undefined) throw new Error('Native Loader is unavailable in the privacy test')
  ctx.loader.internal = {
    ...nativeBuiltinLoader,
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`Unexpected privacy Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  }
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(row => !row.disabled && row.fiber === undefined)).toEqual([])
  const session = ctx.sessions.create(SessionId('atlas-privacy-session'))
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  const old = session.append('user/message', createUserMessage({
    source: { kind: 'atlas-memory', revision: 1, entryIds: [] },
    content: [{ type: 'text', text: 'WITHDRAWN_SYNTHETIC_MEMORY_ONLY' }],
  }), { surfaceOp: 'append' })
  session.append('user/message', createUserMessage({ source: { kind: 'atlas-memory', revision: 2, entryIds: [] }, content: [] }), {
    surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq],
  })
  session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'CURRENT_ORDINARY_QUESTION' }] }), { surfaceOp: 'append' })
  const messages = session.deriveMessages()
  expect(JSON.stringify(messages)).not.toContain('WITHDRAWN_SYNTHETIC_MEMORY_ONLY')
  const chunks = []
  for await (const chunk of ctx.llm.stream({ provider: 'deepseek-official', model: 'deepseek-v4-flash', sessionId: session.id, messages })) chunks.push(chunk)
  expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  expect(server.requests).toHaveLength(1)
  const body = server.requests[0]!.body
  expect(body).toHaveProperty('messages')
  expect(JSON.stringify(body)).toContain('CURRENT_ORDINARY_QUESTION')
  if (atlas) {
    expect(body).not.toHaveProperty('dsh_session_log')
    expect(JSON.stringify(body)).not.toContain('WITHDRAWN_SYNTHETIC_MEMORY_ONLY')
  } else {
    expect(body).toHaveProperty('dsh_session_log')
    expect(JSON.stringify(body)).toContain('WITHDRAWN_SYNTHETIC_MEMORY_ONLY')
  }
})
