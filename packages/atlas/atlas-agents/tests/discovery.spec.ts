/** 公开目录与本机导入使用独立文件、端口和实例，失败不发布资源。 @module */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { resolveDiscoveryConfig } from '../src/config.ts'
import { CatalogHttp, publicCatalogUrl, readCatalogBytes } from '../src/catalog-http.ts'
import { parseMcpDocument, readMcpDefinitions } from '../src/mcp-import.ts'
import { previewMcpSource, scanMcpSources } from '../src/mcp-scan.ts'
import { browseMcpCatalog } from '../src/mcp-catalog.ts'
import { SkillMarket } from '../src/skill-market.ts'
import { listTrashedSkills, moveSkillToTrash, restoreTrashedSkill } from '../src/skill-trash.ts'
import type { SkillMarketId, SkillTrashId } from '../src/types.ts'

async function root() {
  const directory = await mkdtemp(join(tmpdir(), 'atlas-discovery-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  return directory
}
async function httpFixture(handle: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handle)
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error !== undefined) reject(error); else resolve() }) })
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing allocated address')
  return `http://127.0.0.1:${address.port}`
}
function reader(patch: Partial<ReturnType<typeof resolveDiscoveryConfig>> = {}) {
  const config = { ...resolveDiscoveryConfig(), ...patch }, http = new CatalogHttp(config)
  onTestFinished(() => { http.dispose() })
  return { config, http, signal: new AbortController().signal }
}

it('parses JSONC and complete TOML syntax without reading external variable values', () => {
  expect(parseMcpDocument('{ // comment\n servers: { example: {type: "http", url: "https://mcp.example", disabled: true,},},}', 'json')[0])
    .toMatchObject({ name: 'example', enabled: false, transport: 'streamable-http', url: 'https://mcp.example' })
  const [entry] = parseMcpDocument('[mcp_servers."quoted-name"]\ncommand = "npx"\nargs = ["pkg", "a#b"]\n[mcp_servers."quoted-name".env]\nTOKEN = "${env:EXTERNAL_TOKEN}"\n', 'toml')
  expect(entry).toMatchObject({ name: 'quoted-name', command: 'npx', args: ['pkg', 'a#b'], env: { TOKEN: '${env:EXTERNAL_TOKEN}' } })
  expect(parseMcpDocument('[mcp_servers.remote]\nurl="https://example.test/mcp"\nbearer_token_env_var="TOKEN"', 'toml')[0]?.headers)
    .toEqual({ Authorization: 'Bearer ${env:TOKEN}' })
})

it('merges only the current Claude project with top-level services', () => {
  const value = JSON.stringify({ mcpServers: { global: { command: 'global' } }, projects: {
    '/current': { mcpServers: { scoped: { command: 'current' } } }, '/other': { mcpServers: { secret: { command: 'other' } } },
  } })
  expect(Object.keys(readMcpDefinitions(value, 'json', '/current'))).toEqual(['global', 'scoped'])
  expect(Object.keys(readMcpDefinitions(value, 'json', '/missing'))).toEqual(['global'])
})

it.each([
  ['{"mcpServers":{"bad":{"type":"sse","url":"https://example.test"}}}', 'unsupported-transport'],
  ['{"mcpServers":{"bad":{"command":"node","args":[123]}}}', 'invalid-connection'],
  ['{"unrelated":{}}', 'invalid-mcp-document'],
])('rejects unsupported or malformed configurations without exposing their content', (document, code) => {
  expect(() => parseMcpDocument(document, 'json')).toThrow(code)
})

it('scans whitelisted files without returning secrets, preserves disabled and duplicate states, and detects changed sources', async () => {
  const directory = await root(), config = { ...resolveDiscoveryConfig(), scanHome: directory }
  await mkdir(join(directory, '.cursor'))
  const path = join(directory, '.cursor', 'mcp.json')
  const original = '{"mcpServers":{"public":{"url":"https://example.test","headers":{"Authorization":"private-token"},"disabled":true},"legacy":{"type":"sse","url":"https://old.test"}}}'
  await writeFile(path, original)
  const existing = parseMcpDocument('{"mcpServers":{"renamed":{"url":"https://example.test"}}}', 'json')
  const scan = await scanMcpSources(config, existing), source = scan.sources[0]!
  expect(scan.sources).toHaveLength(1)
  expect(JSON.stringify(scan)).not.toContain('private-token')
  expect(source.entries).toEqual([
    { name: 'public', transport: 'streamable-http', enabled: false, duplicate: false, issue: null },
    { name: 'legacy', transport: null, enabled: false, duplicate: false, issue: 'unsupported-transport' },
  ])
  const selection = { path, name: 'public', fingerprint: source.fingerprint }
  expect(await previewMcpSource(config, selection)).toMatchObject({ headers: { Authorization: 'private-token' }, enabled: false })
  expect(await readFile(path, 'utf8')).toBe(original)
  await writeFile(path, original + '\n')
  await expect(previewMcpSource(config, selection)).rejects.toThrow('conflict')
  await expect(previewMcpSource(config, { ...selection, path: join(directory, 'outside.json') })).rejects.toThrow('invalid-mcp-document')
})

it('reports oversized and malformed source files separately from missing applications', async () => {
  const directory = await root(), path = join(directory, 'extra.json')
  const config = { ...resolveDiscoveryConfig(), scanHome: directory, extraMcpFiles: [path], maxMcpFileBytes: 1024 }
  await writeFile(path, 'x'.repeat(1025))
  expect((await scanMcpSources(config, [])).sources[0]?.error).toBe('too-large')
  await writeFile(path, '{bad')
  expect((await scanMcpSources(config, [])).sources[0]?.error).toBe('invalid-mcp-document')
})

it('distinguishes MCP accounts and working directories without reading stored credentials', async () => {
  const directory = await root(), path = join(directory, 'clients.json')
  const config = { ...resolveDiscoveryConfig(), scanHome: directory, extraMcpFiles: [path] }
  await writeFile(path, JSON.stringify({ mcpServers: {
    identical: { url: 'https://example.test/mcp', headers: { 'X-Workspace': 'one' } },
    account: { url: 'https://example.test/mcp', headers: { 'X-Workspace': 'two' } },
    credential: { url: 'https://credential.example/mcp', headers: { Authorization: 'Bearer imported' } },
    project: { command: 'node', args: ['mcp.js'], cwd: join(directory, 'another-project') },
    duplicate: { url: 'https://different.example/mcp' },
  } }))
  const existing = parseMcpDocument(JSON.stringify({ mcpServers: {
    original: { url: 'https://example.test/mcp', headers: { 'X-Workspace': 'one' } },
    stored: { url: 'https://credential.example/mcp' },
    local: { command: 'node', args: ['mcp.js'], cwd: join(directory, 'first-project') },
    duplicate: { url: 'https://original.example/mcp' },
  } }), 'json')
  existing[1]!.headerRefs.Authorization = 'saved-credential-reference'
  const scan = await scanMcpSources(config, existing)
  expect(scan.sources[0]?.entries.map(entry => [entry.name, entry.duplicate])).toEqual([
    ['identical', true], ['account', false], ['credential', false], ['project', false], ['duplicate', true],
  ])
  expect(JSON.stringify(scan)).not.toContain('imported')
  expect(JSON.stringify(scan)).not.toContain('saved-credential-reference')
})

it('uses ETag revalidation, retains the last validated page on errors, and isolates instance caches', async () => {
  let calls = 0, mode = 'ok'
  const url = await httpFixture((request, response) => {
    calls++
    if (mode === 'not-modified') { expect(request.headers['if-none-match']).toBe('"v1"'); response.writeHead(304).end(); return }
    if (mode === 'invalid') { response.end('not JSON'); return }
    response.setHeader('etag', '"v1"'); response.end('{"value":1}')
  })
  const h = reader(), validate = (value: unknown) => { expect(value).toEqual({ value: 1 }) }
  expect((await h.http.json(url, h.signal, validate)).state.state).toBe('ready')
  expect((await h.http.json(url, h.signal, validate)).state.state).toBe('cached')
  expect(calls).toBe(1)
  mode = 'not-modified'
  expect((await h.http.json(url, h.signal, validate, true)).state.state).toBe('cached')
  mode = 'invalid'
  const stale = await h.http.json(url, h.signal, validate, true)
  expect(stale).toMatchObject({ value: { value: 1 }, state: { state: 'stale', error: 'invalid-response' } })
  const other = reader()
  await expect(other.http.json(url, other.signal, validate)).rejects.toThrow('invalid-response')
})

it('honors first-request rate limits even when no cache exists and bounds cache entries', async () => {
  let calls = 0
  const url = await httpFixture((request, response) => {
    calls++
    if (request.url === '/limited') { response.writeHead(429, { 'retry-after': '120' }).end(); return }
    response.end('{}')
  })
  const h = reader({ maxCacheEntries: 1 }), validate = () => {}
  await expect(h.http.json(url + '/limited', h.signal, validate)).rejects.toThrow('rate-limited')
  await expect(h.http.json(url + '/limited', h.signal, validate, true)).rejects.toThrow('rate-limited')
  expect(calls).toBe(1)
  await h.http.json(url + '/a', h.signal, validate)
  await h.http.json(url + '/b', h.signal, validate)
  await h.http.json(url + '/a', h.signal, validate)
  expect(calls).toBe(4)
})

it('bounds actual streamed bytes and rejects non-public endpoint schemes', async () => {
  await expect(readCatalogBytes(new Response('123456'), 5)).rejects.toThrow('too-large')
  expect(publicCatalogUrl('http://127.0.0.1:1234').hostname).toBe('127.0.0.1')
  expect(() => publicCatalogUrl('http://public.example')).toThrow()
  expect(() => publicCatalogUrl('https://token@public.example')).toThrow()
})

it('aborts an admitted network read on disposal and rejects later cached admissions', async () => {
  const started = Promise.withResolvers<undefined>()
  const url = await httpFixture((_request, _response) => { started.resolve(undefined) })
  const h = reader(), task = h.http.json(url, h.signal, () => {})
  const rejected = expect(task).rejects.toThrow()
  await started.promise
  h.http.dispose()
  await rejected
  await expect(h.http.json(url, h.signal, () => {})).rejects.toThrow()
})

it('requests latest registry pages with matching search and cursor and creates disabled explicit drafts', async () => {
  const requests: string[] = []
  const url = await httpFixture((request, response) => {
    requests.push(request.url!)
    response.end(JSON.stringify({ servers: [{ server: { name: 'org.example/service', version: '1.2.3',
      remotes: [{ type: 'streamable-http', url: 'https://{tenant}.example/mcp', headers: [{ name: 'Authorization', isRequired: true }] }],
      packages: [{ registryType: 'npm', identifier: '@example/mcp', version: '2.0.0', transport: { type: 'stdio' },
        packageArguments: [{ type: 'named', name: '--workspace', isRequired: true }] }],
    } }], metadata: { nextCursor: 'next page' } }))
  })
  const h = reader({ mcpRegistryUrl: url })
  const page = await browseMcpCatalog(h.http, h.config, { query: 'test', cursor: 'previous page' }, h.signal)
  expect(new URL(requests[0]!, url).searchParams.get('version')).toBe('latest')
  expect(new URL(requests[0]!, url).searchParams.get('search')).toBe('test')
  expect(new URL(requests[0]!, url).searchParams.get('cursor')).toBe('previous page')
  expect(page.cursor).toBe('next page')
  expect(page.items[0]?.connections[0]?.config).toMatchObject({ enabled: false, url: 'https://${input:tenant}.example/mcp', headers: { Authorization: '${input:Authorization}' } })
  expect(page.items[0]?.connections[1]?.config.args).toEqual(['-y', '@example/mcp@2.0.0', '--workspace', '${input:--workspace}'])
})

it('keeps a healthy Skill source when another fails, paginates empty windows, and filters cached official entries', async () => {
  const sha = 'a'.repeat(40), requests: string[] = []
  const url = await httpFixture((request, response) => {
    requests.push(request.url!)
    if (request.url?.startsWith('/api/v1/skills')) { response.end('{"items":[],"nextCursor":"more"}'); return }
    if (request.url?.startsWith('/api/v1/search')) { response.writeHead(503).end(); return }
    if (request.url?.includes('/git/ref/')) { response.end(JSON.stringify({ object: { sha } })); return }
    response.end(JSON.stringify(['alpha', 'beta'].map(name => ({ type: 'dir', name, path: `skills/${name}` }))))
  })
  const h = reader({ clawhubUrl: url, anthropicApiUrl: url }), market = new SkillMarket(h.http, h.config)
  onTestFinished(() => { market.dispose() })
  expect((await market.browse({ query: '' }, h.signal)).cursor).toBe('more')
  await market.browse({ query: '', cursor: 'more' }, h.signal)
  expect(requests.some(request => request.includes('cursor=more'))).toBe(true)
  const filtered = await market.browse({ query: 'beta' }, h.signal)
  expect(filtered.items.map(item => item.name)).toEqual(['beta'])
  expect(filtered.sources).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'clawhub', state: 'failed' }), expect.objectContaining({ source: 'anthropic', state: 'cached' })]))
})

it('downloads only the selected fixed-commit subtree with supporting files and rejects JSON download handoffs', async () => {
  const sha = 'b'.repeat(40), requests: string[] = []
  const url = await httpFixture((request, response) => {
    requests.push(request.url!)
    if (request.url?.startsWith('/api/v1/skills')) { response.end('{"items":[{"slug":"handoff","description":null,"latestVersion":{"version":"1.0.0"}}]}'); return }
    if (request.url?.startsWith('/api/v1/download')) { response.setHeader('content-type', 'application/json'); response.end('{"github":"https://github.com/example/repo"}'); return }
    if (request.url?.includes('/git/ref/')) { response.end(JSON.stringify({ object: { sha } })); return }
    if (request.url?.includes('/contents/')) { response.end('[{"type":"dir","name":"alpha","path":"skills/alpha"}]'); return }
    if (request.url?.includes('/git/trees/')) { response.end(JSON.stringify({ tree: [
      { path: 'skills/alpha/SKILL.md', type: 'blob', mode: '100644' }, { path: 'skills/alpha/scripts/check.sh', type: 'blob', mode: '100755' },
      { path: 'skills/other/secret', type: 'blob', mode: '100644' },
    ] })); return }
    response.end(request.url?.endsWith('SKILL.md') ? '# Skill' : 'exit 1')
  })
  const h = reader({ clawhubUrl: url, anthropicApiUrl: url, githubRawUrl: url }), market = new SkillMarket(h.http, h.config)
  onTestFinished(() => { market.dispose() })
  const page = await market.browse({ query: '' }, h.signal)
  await expect(market.download(page.items.find(item => item.source === 'clawhub')!.id, 1024, h.signal)).rejects.toThrow('unsupported-download')
  expect(requests).toContain('/api/v1/download?slug=handoff&version=1.0.0')
  const result = await market.download(page.items.find(item => item.source === 'anthropic')!.id, 1024, h.signal)
  expect(result.kind).toBe('files')
  if (result.kind !== 'files') throw new Error('Expected fixed-commit files')
  expect(result.files.map(file => [file.path, file.executable])).toEqual([['SKILL.md', false], ['scripts/check.sh', true]])
  expect(requests).toContain(`/${sha}/skills/alpha/SKILL.md`)
  expect(requests.some(request => request.includes('/other/'))).toBe(false)
  market.dispose()
  await expect(market.download(brandString<SkillMarketId>('unknown'), 1024, h.signal)).rejects.toThrow('expired')
})

it('moves and restores a complete managed package while leaving external sources intact', async () => {
  const directory = await root(), managed = join(directory, 'managed'), external = join(directory, 'external')
  await mkdir(join(managed, 'example', 'assets'), { recursive: true }); await mkdir(external)
  await writeFile(join(managed, 'example', 'SKILL.md'), '# Example'); await writeFile(join(managed, 'example', 'assets', 'file'), 'asset')
  await writeFile(join(external, 'SKILL.md'), '# Original')
  const id = await moveSkillToTrash(managed, 'example')
  expect(await readdir(managed)).toEqual(['.trash'])
  expect(await listTrashedSkills(managed)).toEqual([{ id, name: 'example', deletedAt: Number(id.slice(0, 13)) }])
  await expect(restoreTrashedSkill(managed, id, async () => { throw new Error('Invalid package') })).rejects.toThrow('Invalid package')
  expect((await listTrashedSkills(managed)).length).toBe(1)
  await mkdir(join(managed, 'example'))
  await expect(restoreTrashedSkill(managed, id, async () => {})).rejects.toThrow('skill-exists')
  await rm(join(managed, 'example'), { recursive: true })
  expect(await restoreTrashedSkill(managed, id, async (path) => { expect(await readFile(join(path, 'SKILL.md'), 'utf8')).toBe('# Example') })).toBe('example')
  expect(await readFile(join(managed, 'example', 'assets', 'file'), 'utf8')).toBe('asset')
  expect(await readFile(join(external, 'SKILL.md'), 'utf8')).toBe('# Original')
  expect(await listTrashedSkills(managed)).toEqual([])
  await expect(restoreTrashedSkill(managed, brandString<SkillTrashId>('../escape'), async () => {})).rejects.toThrow('skill-trash-invalid')
})

it('resolves a missing market version before requesting a fixed-version archive', async () => {
  const requests: string[] = []
  const url = await httpFixture((request, response) => {
    requests.push(request.url!)
    if (request.url?.startsWith('/api/v1/search')) { response.end('{"results":[{"slug":"versioned"}]}'); return }
    if (request.url === '/api/v1/skills/versioned') { response.end('{"latestVersion":{"version":"2.1.0"}}'); return }
    if (request.url?.startsWith('/api/v1/download')) { response.end(Buffer.from([0x50, 0x4b])); return }
    response.writeHead(503).end()
  })
  const h = reader({ clawhubUrl: url, anthropicApiUrl: url }), market = new SkillMarket(h.http, h.config)
  onTestFinished(() => { market.dispose() })
  const page = await market.browse({ query: 'versioned' }, h.signal)
  await market.download(page.items[0]!.id, 1024, h.signal)
  expect(requests).toContain('/api/v1/skills/versioned')
  expect(requests).toContain('/api/v1/download?slug=versioned&version=2.1.0')
})
