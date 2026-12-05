/** 正式 Atlas named profile 的真实进程、鉴权 RPC 和当前实例重启恢复验收。 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'

const repository = fileURLToPath(new URL('../../..', import.meta.url))
const children: ChildProcess[] = []
let root: string | undefined

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => { child.once('exit', () => { resolve() }) })
  child.kill('SIGTERM')
  const timeout = setTimeout(() => { child.kill('SIGKILL') }, 10000)
  try { await exited } finally { clearTimeout(timeout) }
}

afterEach(async () => {
  await Promise.all(children.splice(0).map(stop))
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function start(home: string, environment: Readonly<Record<string, string>> = {}) {
  const launch = resolveExampleLaunch({ srcBin: join(repository, 'apps/cli/src/bin.ts'), mode: 'lib', configArgs: ['--profile', 'atlas', '--no-open', '--port', '0'] })
  const safe = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/(?:KEY|TOKEN|SECRET|PASSWORD)/iu.test(name)))
  const child = spawn(launch.command, launch.args, { cwd: root, env: { ...safe, ...launch.env, ...environment, DSH_HOME: home, DSH_AGENTS_HOME: join(home, 'agents'), DSH_TELEMETRY_DISABLED: '1', NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(child)
  let output = ''
  const redact = () => output.replace(/([?&]token=)[^\s]+/gu, '$1<redacted>')
  const url = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => { reject(new Error(`Atlas did not become ready: ${redact()}`)) }, 90000)
    const append = (data: Buffer) => {
      output = (output + data.toString('utf8')).slice(-100000)
      const found = /dsh web: (http:\/\/[^\s]+)/u.exec(output)?.[1]
      if (found !== undefined) { clearTimeout(timeout); resolve(found) }
    }
    child.stdout?.on('data', append); child.stderr?.on('data', append)
    child.once('error', (error) => { clearTimeout(timeout); reject(error) })
    child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Atlas exited (${code}): ${redact()}`)) })
  })
  const authorized = await fetch(url, { redirect: 'manual' })
  const cookie = authorized.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  await authorized.body?.cancel()
  const origin = new URL(url).origin
  let sequence = 0
  const call = async (method: string, args: object = {}): Promise<unknown> => {
    const response = await fetch(`${origin}/api/${method}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: `atlas-${++sequence}`, method, payload: { args } }) })
    expect(response.status).toBe(200)
    const envelope = z.object({ type: z.literal('server-response'), result: z.object({ ok: z.boolean(), value: z.unknown().optional(), error: z.unknown().optional() }) }).parse(await response.json())
    if (!envelope.result.ok) throw new Error(`Atlas RPC refused ${method}: ${JSON.stringify(envelope.result.error)}`)
    return envelope.result.value
  }
  return { child, call }
}

it('keeps a fresh Atlas provider-neutral and preserves explicit profiles, credentials and model selections across restart', { timeout: 240000 }, async () => {
  root = await mkdtemp(join(tmpdir(), 'atlas-models-'))
  const profileHome = join(root, 'profiles')
  const credentialHome = join(root, 'credentials')
  const modelCatalog = z.object({ default: z.object({ provider: z.string(), model: z.string() }),
    groups: z.array(z.object({ id: z.string(), models: z.array(z.object({ id: z.string() })) })) })
  const settingsView = z.object({ namespaces: z.array(z.object({ ns: z.string(),
    value: z.unknown(), base: z.unknown().optional(), user: z.unknown().optional() })) })
  const first = await start(profileHome)
  const initial = modelCatalog.parse(await first.call('session/modelCatalog'))
  expect(initial.default).toEqual({ provider: '', model: '' })
  expect(initial.groups.flatMap(group => group.models)).toEqual([])
  const directory = z.array(z.object({ provider: z.string(), settingsNs: z.string(), settingsPath: z.array(z.string()) }))
    .parse(await first.call('llm/listConfigurableProviders'))
  expect(directory).toContainEqual(expect.objectContaining({ provider: 'deepseek-official', settingsNs: 'llm-deepseek', settingsPath: [] }))
  expect(directory).toContainEqual(expect.objectContaining({ provider: 'openai', settingsNs: 'llm-pi-ai' }))
  const untouched = settingsView.parse(await first.call('settings/describe'))
  expect(untouched.namespaces.find(row => row.ns === 'llm-deepseek')).toMatchObject({
    base: { apiKeyEnv: 'DEEPSEEK_API_KEY' }, user: {},
  })
  expect(untouched.namespaces.find(row => row.ns === 'llm-pi-ai')).toMatchObject({ value: { providers: {} }, user: {} })
  expect(await first.call('credentials/describe', { refs: ['DEEPSEEK_API_KEY'] })).toMatchObject({ DEEPSEEK_API_KEY: { configured: false } })

  await first.call('settings/update', { ns: 'llm-deepseek', patch: {
    baseURL: 'https://example.invalid/native', models: [{ id: 'synthetic-native-model' }],
  } })
  await first.call('settings/update', { ns: 'llm-pi-ai', patch: { providers: { 'acceptance-models': {
    displayName: 'User-configured provider', api: 'openai-completions', baseURL: 'https://example.invalid/v1',
    apiKeyEnv: 'ATLAS_CONFIGURED_MODEL_KEY', models: [{ id: 'synthetic-custom-model', name: 'Synthetic custom model' }],
  } } } })
  await first.call('credentials/set', { ref: 'ATLAS_CONFIGURED_MODEL_KEY', value: 'synthetic-configured-model-key' })
  await first.call('settings/update', { ns: 'agent-default-model', patch: { provider: 'acceptance-models', model: 'synthetic-custom-model' } })
  await stop(first.child)
  const configured = await start(profileHome)
  const selected = modelCatalog.parse(await configured.call('session/modelCatalog'))
  expect(selected.default).toEqual({ provider: 'acceptance-models', model: 'synthetic-custom-model' })
  expect(selected.groups.find(group => group.id === 'acceptance-models')?.models).toContainEqual({ id: 'synthetic-custom-model' })
  expect(selected.groups.find(group => group.id === 'deepseek-official')?.models ?? []).toEqual([])
  const explicit = settingsView.parse(await configured.call('settings/describe'))
  expect(explicit.namespaces.find(row => row.ns === 'llm-deepseek')).toMatchObject({ user: {
    baseURL: 'https://example.invalid/native', models: [{ id: 'synthetic-native-model' }],
  } })
  expect(explicit.namespaces.find(row => row.ns === 'llm-pi-ai')).toMatchObject({ user: { providers: { 'acceptance-models': {
    displayName: 'User-configured provider', apiKeyEnv: 'ATLAS_CONFIGURED_MODEL_KEY',
  } } } })
  expect(await configured.call('credentials/describe', { refs: ['ATLAS_CONFIGURED_MODEL_KEY'] }))
    .toMatchObject({ ATLAS_CONFIGURED_MODEL_KEY: { configured: true } })
  await stop(configured.child)

  // 非官方测试端点不跟随官方模型列表；仅使用本地静态目录，不发出外网请求。
  const environment = { DEEPSEEK_BASE_URL: 'https://example.invalid/v1' }
  const credentials = await start(credentialHome, environment)
  await credentials.call('credentials/set', { ref: 'DEEPSEEK_API_KEY', value: 'synthetic-existing-deepseek-key' })
  await stop(credentials.child)
  const existing = await start(credentialHome, environment)
  const nativeSettings = settingsView.parse(await existing.call('settings/describe'))
  expect(nativeSettings.namespaces.find(row => row.ns === 'llm-deepseek')?.user).toEqual({})
  expect(await existing.call('credentials/describe', { refs: ['DEEPSEEK_API_KEY'] })).toMatchObject({ DEEPSEEK_API_KEY: { configured: true } })
  const nativeCatalog = modelCatalog.parse(await existing.call('session/modelCatalog'))
  expect(nativeCatalog.default).toEqual({ provider: '', model: '' })
  const nativeModel = nativeCatalog.groups.find(group => group.id === 'deepseek-official')?.models[0]
  expect(nativeModel).toBeDefined()
  if (nativeModel === undefined) throw new Error('Configured native provider did not expose its static model directory')
  await existing.call('settings/update', { ns: 'agent-default-model', patch: { provider: 'deepseek-official', model: nativeModel.id } })
  await stop(existing.child)
  const resumed = await start(credentialHome, environment)
  expect(modelCatalog.parse(await resumed.call('session/modelCatalog')).default)
    .toEqual({ provider: 'deepseek-official', model: nativeModel.id })
  expect(await resumed.call('credentials/describe', { refs: ['DEEPSEEK_API_KEY'] })).toMatchObject({ DEEPSEEK_API_KEY: { configured: true } })
})

it('replaces populated current application data at named-profile restart and retains local credentials', { timeout: 240000 }, async () => {
  root = await mkdtemp(join(tmpdir(), 'atlas-product-'))
  const firstHome = join(root, 'first')
  await mkdir(firstHome)
  const first = await start(firstHome)
  expect(z.object({ default: z.object({ provider: z.literal(''), model: z.literal('') }) }).parse(await first.call('session/modelCatalog')).default).toEqual({ provider: '', model: '' })
  const preference = 'Atlas synthetic preference: prefer calm green.'
  const memory = z.object({ ok: z.literal(true), value: z.object({ id: z.string(), text: z.string() }) }).parse(await first.call('atlasMemory/create', { request: { kind: 'fact', scope: { kind: 'personal' }, title: 'Synthetic preference', text: preference, source: { text: preference, label: 'Acceptance fixture' }, candidate: false } }))
  const note = z.object({ id: z.string(), version: z.number() }).parse(await first.call('atlasWorkbench/saveNote', { request: { ifVersion: null, title: 'Acceptance note', text: 'Persist through application backup', color: 'green', pinned: true, assets: [] } }))
  await first.call('settings/update', { ns: 'locale', patch: { preference: 'en' } })
  await first.call('settings/update', { ns: 'ui-theme', patch: { fontSize: 15, preference: 'dark' } })
  await first.call('credentials/set', { ref: 'ATLAS_TEST_KEY', value: 'synthetic-secret-not-exported' })
  const balances = z.object({ revision: z.number() }).parse(await first.call('atlasBalances/catalog'))
  await first.call('atlasBalances/configure', { request: { provider: 'acceptance-balance', query: { adapter: 'deepseek', endpoint: 'https://example.invalid/user/balance', credentialRef: 'ATLAS_TEST_KEY' }, ifRevision: balances.revision } })
  const record = z.object({ id: z.string() }).parse(await first.call('atlasRecovery/createBackup'))
  const document = z.string().parse(await first.call('atlasRecovery/download', { id: record.id }))
  const archive = z.object({ files: z.array(z.object({ data: z.string() })) }).parse(JSON.parse(document))
  const contents = archive.files.map(file => Buffer.from(file.data, 'base64').toString('utf8')).join('\n')
  expect(contents).toContain(preference)
  expect(document).toContain('acceptance-balance')
  expect(document).toContain('ATLAS_TEST_KEY')
  expect(document).not.toContain('synthetic-secret-not-exported')
  expect(contents).not.toContain('synthetic-secret-not-exported')
  const status = JSON.stringify(await first.call('atlasRecovery/status'))
  expect(status).not.toContain(preference)
  expect(status).not.toContain('Acceptance note')

  await first.call('atlasWorkbench/saveNote', { request: { id: note.id, ifVersion: note.version, title: 'Later note', text: 'Replace this later state', color: 'neutral', pinned: false, assets: [] } })
  const later = z.object({ ok: z.literal(true), value: z.object({ id: z.string() }) }).parse(await first.call('atlasMemory/create', { request: { kind: 'fact', scope: { kind: 'personal' }, title: 'Later memory', text: 'Created after backup', source: { text: 'Created after backup', label: 'Later fixture' }, candidate: false } }))
  await first.call('credentials/set', { ref: 'ATLAS_TEST_KEY', value: 'synthetic-kept-locally' })
  const preview = z.object({ digest: z.string(), categories: z.array(z.object({ name: z.string() })) }).parse(await first.call('atlasRecovery/preview', { request: { document } }))
  expect(preview.categories.map(row => row.name)).toEqual(['storages', 'sessions', 'attachments', 'managed-skills'])
  const malformed = JSON.parse(document) as { settings: { ns: string; section: Record<string, unknown> }[] }
  malformed.settings.push({ ns: 'locale', section: { unknownAtlasField: true } })
  malformed.settings = malformed.settings.filter((row, index, rows) => row.ns !== 'locale' || index === rows.findLastIndex(other => other.ns === 'locale'))
  await expect(first.call('atlasRecovery/preview', { request: { document: JSON.stringify(malformed) } })).rejects.toThrow('RPC refused')
  await expect(first.call('atlasRecovery/restore', { request: { document, expectedDigest: 'wrong-file' } })).rejects.toThrow('RPC refused')
  expect(await first.call('atlasRecovery/restore', { request: { document, expectedDigest: preview.digest } })).toMatchObject({ restartRequired: true })
  const pending = z.object({ pendingRestore: z.boolean(), records: z.array(z.object({ kind: z.string() })) }).parse(await first.call('atlasRecovery/status'))
  expect(pending.pendingRestore).toBe(true)
  expect(pending.records.some(row => row.kind === 'safety')).toBe(true)
  expect(await first.call('atlasWorkbench/catalog')).toMatchObject({ notes: [expect.objectContaining({ id: note.id, title: 'Later note' })] })
  await stop(first.child)
  const restarted = await start(firstHome)
  const memories = z.object({ entries: z.array(z.object({ id: z.string(), text: z.string() })) }).parse(await restarted.call('atlasMemory/catalog'))
  expect(memories.entries).toContainEqual(expect.objectContaining({ id: memory.value.id, text: preference }))
  expect(memories.entries.some(entry => entry.id === later.value.id)).toBe(false)
  expect(await restarted.call('atlasWorkbench/catalog')).toMatchObject({ notes: [expect.objectContaining({ id: note.id, title: 'Acceptance note', color: 'green', pinned: true })] })
  expect(await restarted.call('atlasRecovery/status')).toMatchObject({ pendingRestore: false })
  expect(await restarted.call('credentials/describe', { refs: ['ATLAS_TEST_KEY'] })).toMatchObject({ ATLAS_TEST_KEY: { configured: true } })
  expect(await readFile(join(firstHome, '.credentials.yaml'), 'utf8')).toContain('synthetic-kept-locally')
  const restoredBalances = z.object({ providers: z.array(z.object({ provider: z.string(), status: z.string(), updatedAt: z.number().nullable(), values: z.array(z.unknown()), query: z.unknown() })) }).parse(await restarted.call('atlasBalances/catalog'))
  expect(restoredBalances.providers.find(row => row.provider === 'acceptance-balance')).toMatchObject({
    provider: 'acceptance-balance', status: 'idle', updatedAt: null, values: [],
    query: { adapter: 'deepseek', endpoint: 'https://example.invalid/user/balance', credentialRef: 'ATLAS_TEST_KEY' },
  })
})
