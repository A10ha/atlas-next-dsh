/** 验证已有配置档、独立插件和所有者界面可随 Atlas 进行装配和卸载。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const atlas = '@atlas-next/dsh-atlas'
const fixture = '@atlas-next/dsh-profile-fixture'
const preset = 'profile-fixture-default'
const permissionPreset = 'profile-fixture-read-only'
const title = 'Native session created before the Atlas installation'
const noteTitle = 'Atlas note beside the existing profile data'
const factText = 'The profile fixture keeps native and Atlas data across upgrades.'
const atlasReadEndpoints = ['atlasWorkbench/catalog', 'atlasMemory/catalog', 'atlasChannels/catalog',
  'atlasRecovery/status', 'atlasDashboard/snapshot']

async function packFixture(directory, bin, version) {
  const source = join(directory, 'custom-plugin')
  await mkdir(source)
  const native = createRequire(await realpath(bin))
  const typert = JSON.parse(await readFile(join(dirname(native.resolve('@deepseek-ai/dsh-typert-protocol')), '../package.json'), 'utf8')).version
  await Promise.all([
    cp(new URL('../evidence/dsh-plugin-phase1-2026-12-04/coexistence-fixture.mjs', import.meta.url), join(source, 'index.js')),
    writeFile(join(source, 'package.json'), JSON.stringify({ name: fixture, version: '0.0.1', type: 'module', private: true,
      exports: './index.js', engines: { dsh: version }, files: ['index.js', 'cordis.patch.yml'],
      peerDependencies: { '@deepseek-ai/dsh-typert-protocol': typert }, dsh: { bundle: { patch: './cordis.patch.yml' } },
    }) + '\n'),
    writeFile(join(source, 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: 'profile-fixture', name: fixture },
      { id: 'preset-profile-fixture', name: '@deepseek-ai/dsh-agent-preset', config: { id: preset, label: 'Profile fixture default', plugins: [] } },
    ] }]) + '\n'),
  ])
  execFileSync('pnpm', ['pack', '--pack-destination', directory], { cwd: source, stdio: 'pipe' })
  return join(directory, 'atlas-next-dsh-profile-fixture-0.0.1.tgz')
}

export async function verifyCoexistence({ browser, start, stop, cli, request, call, acknowledgePreview, bin, workspace, runDirectory, tarball, previous }) {
  const home = join(runDirectory, 'home')
  const patch = join(home, 'profiles', 'web', 'cordis.patch.yml')
  const config = [
    '- id: skill', '  config:', "    collectCacheMaxEntries: !!js Number('1')",
    '- id: approval', '  config:', `    policy: !!js '"never"'`,
    '- id: sandbox-policy', '  config:', "    workspaceRoot: !!js dshHomePath('restricted-root')", '    mode: read-only',
    '- id: permission', '  config:', '    defaultPreset: ' + permissionPreset, '    presets:', '      ' + permissionPreset + ':',
    '        sandbox: read-only', '        approval: never',
    '- id: agent-preset-registry', '  config:', '    default: ' + preset,
    '',
  ].join('\n')
  await start()
  await stop()
  const customBundle = await packFixture(runDirectory, bin, cli('--version').trim())
  const install = tar => cli('plugin', '--profile', 'web', 'add', tar, '--registry=https://registry.npmjs.org')
  install(customBundle)
  await writeFile(patch, config)
  let host = await start()
  const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
  await call(host, 'session/rename', { request: { sessionId, title } })
  await acknowledgePreview(host)
  const settings = await call(host, 'settings/update', { ns: 'ui-theme', patch: { preference: 'dark' } })
  assert.equal(settings.value.preference, 'dark')
  const savedPatch = await readFile(patch, 'utf8')
  async function assertNativeHistory() {
    const history = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 20 } })
    assert.ok(JSON.stringify(history).includes(title))
  }

  async function assertExistingProfile() {
    assert.equal(await readFile(patch, 'utf8'), savedPatch)
    const row = (await call(host, 'pluginManager/listBundles')).find(row => row.name === fixture)
    assert.equal(row?.enabled, true)
    const { presets } = await call(host, 'agentPresets/list')
    assert.equal(presets.find(row => row.isDefault)?.id, preset)
    assert.equal(presets.find(row => row.id === preset)?.broken, undefined)
    const { namespaces } = await call(host, 'settings/describe')
    assert.equal(namespaces.find(row => row.ns === 'ui-theme')?.value.preference, 'dark')
    await assertNativeHistory()
    assert.deepEqual(await call(host, 'atlasProfileFixture/check'), {
      discoveries: ['a', 'b', 'a'], approval: 'never', sandboxMode: 'read-only', sandboxRoot: join(home, 'restricted-root'),
      defaultPermissionPreset: permissionPreset,
    })
  }

  async function createAtlasData() {
    const note = await call(host, 'atlasWorkbench/saveNote', { request: {
      ifVersion: null, title: noteTitle, text: 'Safe profile coexistence fixture', color: 'neutral', pinned: false, assets: [],
    } })
    const saved = await call(host, 'atlasMemory/create', { request: {
      kind: 'fact', scope: { kind: 'personal' }, title: 'Profile fixture fact', text: factText, candidate: false,
      source: { text: factText, label: 'Profile fixture evidence' },
    } })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const fact = (await call(host, 'atlasMemory/catalog')).entries.find(row => row.id === saved.value.id)
    assert.equal(fact?.status, 'confirmed')
    assert.equal(fact.text, factText)
    return { note, fact }
  }

  async function assertAtlasData({ note, fact }) {
    assert.deepEqual((await call(host, 'atlasWorkbench/catalog')).notes.find(row => row.id === note.id), note)
    assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries.find(row => row.id === fact.id), fact)
    for (const endpoint of atlasReadEndpoints.slice(2)) await call(host, endpoint)
  }

  async function assertAtlasReleased({ cold = false } = {}) {
    const outcomes = {}
    for (const endpoint of atlasReadEndpoints) {
      const response = await request(host, endpoint)
      const code = response.result?.error?.code
      if (cold && response.status === 404) outcomes[endpoint] = 404
      else {
        assert.equal(code, 'gateway/definition-unavailable', `${endpoint} returned ${JSON.stringify(response)}`)
        outcomes[endpoint] = code
      }
    }
    await assertExistingProfile()
    return outcomes
  }

  await assertExistingProfile()
  console.log('Original profile read the configured Skill cache, approval, sandbox, preset and theme.')
  await stop()
  let upgradedFrom
  let data
  if (previous !== undefined) {
    install(previous)
    host = await start()
    const prior = (await call(host, 'pluginManager/listBundles')).find(row => row.name === atlas)
    assert.ok(prior?.enabled)
    if (/^0\.1\.0-alpha\.45(?:\.dsh23)?$/u.test(prior.version)) {
      assert.match(host.diagnostics(), /collectCacheMaxEntries expected number/u)
      const inactive = await request(host, 'atlasProfileFixture/check')
      assert.ok(inactive.status === 404 || inactive.result?.error?.code === 'gateway/definition-unavailable')
      assert.equal(await readFile(patch, 'utf8'), savedPatch)
      await assertNativeHistory()
    } else {
      await assertExistingProfile()
      data = await createAtlasData()
    }
    upgradedFrom = prior.version
    await stop()
  }
  install(tarball)
  host = await start()
  await assertExistingProfile()
  const upgradedData = data !== undefined
  const current = (await call(host, 'pluginManager/listBundles')).find(row => row.name === atlas)
  assert.ok(current?.enabled)
  if (upgradedFrom !== undefined) assert.notEqual(current.version, upgradedFrom)
  data ??= await createAtlasData()
  await assertAtlasData(data)
  const off = await call(host, 'pluginManager/setBundleEnabled', { name: atlas, enabled: false })
  assert.equal(off.application, 'applied', JSON.stringify(off))
  await assertAtlasReleased()
  await stop()
  host = await start()
  assert.equal((await call(host, 'pluginManager/listBundles')).find(row => row.name === atlas)?.enabled, false)
  const coldDisabledEndpoints = await assertAtlasReleased({ cold: true })
  const on = await call(host, 'pluginManager/setBundleEnabled', { name: atlas, enabled: true })
  assert.equal(on.application, 'applied', JSON.stringify(on))
  await assertExistingProfile()
  await assertAtlasData(data)
  console.log('Atlas data and the custom profile survived replacement, disablement, a cold start and reenablement.')

  const page = await browser.newPage({ locale: 'en-US' })
  try {
    await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }),
      dialog => dialog.getByRole('button', { name: 'Close', exact: true }).evaluateAll(buttons => buttons[0]?.click()))
    await page.goto(host.launchUrl)
    await page.getByRole('button', { name: 'Quick note', exact: true }).waitFor()
    await page.locator('body[data-ds-dark-theme]').waitFor()
  } finally { await page.close() }

  const removed = await call(host, 'pluginManager/removeBundle', { name: atlas })
  assert.equal(removed.application, 'applied', JSON.stringify(removed))
  await assertAtlasReleased()
  await stop()
  install(tarball)
  host = await start()
  await assertExistingProfile()
  await assertAtlasData(data)
  console.log(JSON.stringify({ userPatchUnchanged: true, existingBundle: true, selectedPreset: true, existingTheme: true, nativeHistory: true,
    nativeSkillCache: true, approvalAndSandboxConfig: true, browserOwner: true, upgradedFrom, currentVersion: current.version, upgradedData,
    coldDisabledEndpoints, reenabledAndReadBack: true, hotRemoval: removed.application, reinstallReadBack: true }))
}
