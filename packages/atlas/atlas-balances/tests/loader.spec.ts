/** 真实 Loader、原生设置与凭据、受控 HTTP 的余额查询回归。 */
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse, Server } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Llm from '@deepseek-ai/dsh-llm'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { afterEach, expect, it, vi } from 'vitest'
import { profileComposition } from '../../../settings/settings/tests/profile-composition.ts'
import AtlasBalances from '../src/index.ts'
import type { BalanceCatalog, BalanceQuery } from '../src/types.ts'

const contexts: Context[] = []; const roots: string[] = []; const servers: Server[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(servers.splice(0).map(async (server) => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
  }))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  vi.restoreAllMocks()
})
async function server(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<string> {
  const instance = createServer(handler); servers.push(instance); instance.listen(0, '127.0.0.1'); await once(instance, 'listening')
  const address = instance.address(); if (address === null || typeof address === 'string') throw new Error('Missing test address')
  return `http://127.0.0.1:${address.port}`
}
async function load(queries: Record<string, BalanceQuery> = {}, timeoutMs = 2000) {
  const root = await mkdtemp(join(tmpdir(), 'atlas-balances-')); roots.push(root)
  await writeFile(join(root, 'credentials.yml'), 'version: 1\nrefs:\n  BALANCE_TEST_KEY: synthetic-balance-key\n  BALANCE_ALT_KEY: synthetic-balance-key\n', { mode: 0o600 })
  const file = join(root, 'cordis.yml')
  await writeFile(file, JSON.stringify([
    { id: 'llm', name: 'cordis:llm' },
    { id: 'credentials', name: 'cordis:credentials', config: { path: join(root, 'credentials.yml'), watch: false, debounceMs: 0 } },
    { id: 'atlas-balances', name: 'cordis:balances', config: { queries, timeoutMs, staleAfterMs: 1000, maxResponseBytes: 1024 } },
  ]))
  const ctx = new Context(); contexts.push(ctx); ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader); ctx.loader.builtins.include = Include
  Object.assign(ctx.loader.builtins, { llm: Llm, credentials: Credentials, balances: AtlasBalances })
  const path = await profileComposition(ctx, root, file)
  const unavailable = [...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)
  expect(unavailable.map(entry => entry.options.name)).toEqual([])
  ctx.llm.registerConfigurableProviders(['alpha', 'beta', 'unsupported', 'deepseek-official'].map(provider => ({
    provider, displayName: provider, settingsNs: 'test', settingsPath: [],
  })))
  return { ctx, path, root }
}
function row(catalog: BalanceCatalog, provider: string) { const found = catalog.providers.find(value => value.provider === provider); if (found === undefined) throw new Error('Missing route'); return found }
const ds = { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' }] }

it('queries two real HTTP formats, distinguishes true zero, and never exports the resolved secret', async () => {
  const requests: { method: string | undefined; url: string | undefined; auth: string | undefined }[] = []
  const endpoint = await server((request, response) => {
    requests.push({ method: request.method, url: request.url, auth: request.headers.authorization })
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(request.url === '/user/balance' ? ds : { data: { total_credits: 25, total_usage: 25 } }))
  })
  const { ctx, path } = await load({
    alpha: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' },
    beta: { adapter: 'openrouter', endpoint: endpoint + '/credits', credentialRef: 'BALANCE_TEST_KEY' },
  })
  expect(row(ctx.atlasBalances.catalog(), 'alpha').status).toBe('idle')
  expect(requests).toHaveLength(0)
  expect(row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha')).toMatchObject({ status: 'success', values: [{ currency: 'CNY', remaining: '12.34' }] })
  expect(row(await ctx.atlasBalances.refresh({ provider: 'beta' }), 'beta')).toMatchObject({ status: 'success', values: [{ currency: 'USD', remaining: '0.000000' }] })
  expect(requests.map(request => request.method)).toEqual(['GET', 'GET'])
  expect(requests.every(request => request.auth === 'Bearer synthetic-balance-key')).toBe(true)
  expect(row(ctx.atlasBalances.catalog(), 'unsupported').status).toBe('unsupported')
  expect(row(ctx.atlasBalances.catalog(), 'deepseek-official').status).toBe('unconfigured')
  const before = ctx.atlasBalances.catalog()
  await ctx.atlasBalances.configure({ provider: 'alpha', ifRevision: before.revision, query: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_ALT_KEY' } })
  expect(requests).toHaveLength(2)
  expect(await readFile(path, 'utf8')).toContain('BALANCE_ALT_KEY')
  expect(await readFile(path, 'utf8')).not.toContain('synthetic-balance-key')
  expect(JSON.stringify(ctx.atlasBalances.catalog())).not.toContain('synthetic-balance-key')
  expect(JSON.stringify(ctx.settings.describe({ redactSecrets: true }))).not.toContain('synthetic-balance-key')
  await expect(ctx.atlasBalances.configure({ provider: 'alpha', ifRevision: before.revision, query: null })).rejects.toThrow()
})

it('keeps an expired last value on failure and never turns first-time failures into zero', async () => {
  let mode: 'success' | 'http' | 'invalid' | 'large' = 'success'
  const endpoint = await server((_request, response) => {
    if (mode === 'http') { response.writeHead(403); response.end('management key required'); return }
    response.end(mode === 'success' ? JSON.stringify(ds) : mode === 'invalid' ? '{}' : 'x'.repeat(2048))
  })
  const query: BalanceQuery = { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' }
  const { ctx } = await load({ alpha: query, beta: query })
  const success = row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha')
  mode = 'http'
  const failed = row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha')
  expect(failed).toMatchObject({ status: 'failed', stale: true, httpStatus: 403, values: success.values, updatedAt: success.updatedAt })
  expect(row(await ctx.atlasBalances.refresh({ provider: 'beta' }), 'beta')).toMatchObject({ status: 'failed', values: [], updatedAt: null })
  mode = 'invalid'
  expect(row(await ctx.atlasBalances.refresh({ provider: 'beta' }), 'beta').error).toBe('invalid-response')
  mode = 'large'
  expect(row(await ctx.atlasBalances.refresh({ provider: 'beta' }), 'beta').error).toBe('invalid-response')
  mode = 'success'
  const fresh = row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha')
  vi.spyOn(Date, 'now').mockReturnValue((fresh.updatedAt ?? 0) + 1001)
  expect(row(ctx.atlasBalances.catalog(), 'alpha').status).toBe('stale')
})

it('coalesces refreshes, cancels HTTP work and drains pending queries on unload', async () => {
  let received = Promise.withResolvers<undefined>(); let closed = Promise.withResolvers<undefined>(); let count = 0
  const endpoint = await server((_request, response) => { count++; response.on('close', () => { closed.resolve(undefined) }); received.resolve(undefined) })
  const { ctx } = await load({ alpha: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } })
  const first = ctx.atlasBalances.refresh({ provider: 'alpha' })
  const duplicate = ctx.atlasBalances.refresh({ provider: 'alpha' })
  expect(duplicate).toBe(first)
  await received.promise
  expect(row(ctx.atlasBalances.catalog(), 'alpha').status).toBe('loading')
  expect(ctx.atlasBalances.cancel({ provider: 'alpha' })).toBe(true)
  expect(row(await first, 'alpha')).toMatchObject({ status: 'idle', error: null, checkedAt: null, updatedAt: null })
  await closed.promise
  expect(count).toBe(1)
  received = Promise.withResolvers<undefined>(); closed = Promise.withResolvers<undefined>()
  const pending = ctx.atlasBalances.refresh({ provider: 'alpha' })
  const settled = pending.then(() => 'resolved', () => 'cancelled')
  await received.promise
  await ctx.fiber.dispose()
  expect(await settled).toBe('cancelled')
  await closed.promise
})

it.each(['success', 'http'] as const)('preserves the previous %s result when a later refresh is cancelled', async (previous) => {
  let mode: 'success' | 'http' | 'waiting' = 'success'
  const entered = Promise.withResolvers<undefined>()
  const endpoint = await server((_request, response) => {
    if (mode === 'waiting') { entered.resolve(undefined); return }
    if (mode === 'http') { response.writeHead(503); response.end('unavailable'); return }
    response.end(JSON.stringify(ds))
  })
  const { ctx } = await load({ alpha: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } })
  await ctx.atlasBalances.refresh({ provider: 'alpha' })
  if (previous === 'http') { mode = 'http'; await ctx.atlasBalances.refresh({ provider: 'alpha' }) }
  const before = row(ctx.atlasBalances.catalog(), 'alpha')
  vi.spyOn(Date, 'now').mockReturnValue((before.checkedAt ?? 0) + 20)
  mode = 'waiting'
  const pending = ctx.atlasBalances.refresh({ provider: 'alpha' })
  await entered.promise
  expect(ctx.atlasBalances.cancel({ provider: 'alpha' })).toBe(true)
  expect(row(await pending, 'alpha')).toEqual(before)
  expect(ctx.atlasBalances.cancel({ provider: 'alpha' })).toBe(false)
  mode = 'success'
  const retry = row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha')
  expect(retry).toMatchObject({ status: 'success', error: null, httpStatus: null, values: before.values })
  expect(retry.updatedAt).toBe((before.checkedAt ?? 0) + 20)
})

it('times out hanging queries, detects missing credentials and rejects secret-bearing or redirected endpoints', async () => {
  const endpoint = await server((_request, _response) => {})
  const { ctx } = await load({ alpha: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } }, 1000)
  expect(row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha').error).toBe('timeout')
  let catalog = ctx.atlasBalances.catalog()
  catalog = await ctx.atlasBalances.configure({ provider: 'alpha', ifRevision: catalog.revision, query: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'MISSING_BALANCE_KEY' } })
  expect(row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha').error).toBe('missing-credential')
  await expect(ctx.atlasBalances.configure({ provider: 'alpha', ifRevision: catalog.revision, query: { adapter: 'deepseek', endpoint: endpoint + '/user/balance?token=hidden', credentialRef: 'BALANCE_TEST_KEY' } })).rejects.toThrow()
  let redirected = 0
  const target = await server((_request, response) => { redirected++; response.end(JSON.stringify(ds)) })
  const redirect = await server((_request, response) => { response.writeHead(302, { Location: target + '/user/balance' }); response.end() })
  await ctx.atlasBalances.configure({ provider: 'alpha', ifRevision: ctx.atlasBalances.catalog().revision,
    query: { adapter: 'deepseek', endpoint: redirect + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } })
  expect(row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha').error).toBe('network')
  expect(redirected).toBe(0)

})

it('drops a superseded endpoint response when query settings change', async () => {
  const entered = Promise.withResolvers<undefined>()
  let oldResponse: ServerResponse | undefined
  const oldEndpoint = await server((_request, response) => { oldResponse = response; entered.resolve(undefined) })
  const newEndpoint = await server((_request, response) => { response.end(JSON.stringify({ ...ds,
    balance_infos: [{ ...ds.balance_infos[0], total_balance: '99.00' }] })) })
  const { ctx } = await load({ alpha: { adapter: 'deepseek', endpoint: oldEndpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } })
  const pending = ctx.atlasBalances.refresh({ provider: 'alpha' })
  await entered.promise
  await ctx.atlasBalances.configure({ provider: 'alpha', ifRevision: ctx.atlasBalances.catalog().revision,
    query: { adapter: 'deepseek', endpoint: newEndpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } })
  oldResponse?.end(JSON.stringify(ds))
  expect(row(await pending, 'alpha')).toMatchObject({ status: 'idle', values: [], updatedAt: null })
  expect(row(await ctx.atlasBalances.refresh({ provider: 'alpha' }), 'alpha')).toMatchObject({ status: 'success', values: [{ remaining: '99.00' }] })
})

it('releases an outstanding credential wait on unload and ignores the late value', async () => {
  let requests = 0
  const endpoint = await server((_request, response) => { requests++; response.end(JSON.stringify(ds)) })
  const { ctx } = await load({ alpha: { adapter: 'deepseek', endpoint: endpoint + '/user/balance', credentialRef: 'BALANCE_TEST_KEY' } })
  const credential = await ctx.credentials.resolve(credentialRef('BALANCE_TEST_KEY'))
  const waiting = Promise.withResolvers<Awaited<ReturnType<typeof ctx.credentials.resolve>>>()
  const resolve = vi.spyOn(ctx.credentials, 'resolve').mockReturnValue(waiting.promise)
  const pending = ctx.atlasBalances.refresh({ provider: 'alpha' })
  const outcome = pending.then(() => 'resolved', () => 'cancelled')
  expect(resolve).toHaveBeenCalledTimes(1)
  await ctx.fiber.dispose()
  expect(await outcome).toBe('cancelled')
  waiting.resolve(credential)
  await Promise.resolve(undefined)
  expect(requests).toBe(0)
})
