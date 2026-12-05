import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const noteTitle = 'Atlas note saved before the DSH upgrade'
const historyTitle = 'Native session saved before the DSH upgrade'
const jobTitle = 'Automation saved before the DSH upgrade'
const firstPrompt = 'Keep the fictional observatory open for this upgrade test.'
const nextPrompt = 'Continue the observatory discussion after the upgrade.'
const returnPrompt = 'Continue the same discussion after returning to the original version.'
const skillName = 'atlas-host-upgrade-fixture'
const originalSkillText = 'Fixture instructions saved by the original DSH host.'
const updatedSkillText = 'Fixture instructions revised by the upgraded DSH host.'
const mcpId = 'host-upgrade-local'
const mcpTool = 'mcp__atlas_fixture__echo'
const credentialVariable = 'ATLAS_MCP_BACKUP_TOKEN'
const startupFailure = 'Controlled Atlas workbench startup failure'
const noteImage = {
  name: 'upgrade-fixture.png',
  mediaType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC',
}

function manifest(tarball) {
  return JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
}

/** 从已通过准入的候选包生成仅用于故障演练的同名包。 */
async function failingUpgrade(tarball, runDirectory) {
  const staging = await mkdtemp(join(runDirectory, 'startup-failure-'))
  execFileSync('tar', ['-xf', tarball, '-C', staging])
  const source = join(staging, 'package')
  const installed = manifest(tarball)
  const version = `${installed.version}.startup-failure`
  const entry = join(source, 'lib', 'index.js')
  const original = await readFile(entry, 'utf8')
  await writeFile(entry, `throw new Error(${JSON.stringify(startupFailure)});\n${original}`)
  await writeFile(join(source, 'package.json'), JSON.stringify({ ...installed, version, private: true }) + '\n')
  const output = execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', staging], { cwd: source, encoding: 'utf8' })
  const [{ filename }] = JSON.parse(output)
  return { tarball: join(staging, filename), version }
}

/** 验证两个原版宿主在同一隔离 home 中换版，保留数据和原生配置。 */
export async function verifyHostUpgrade({ start, stop, cli, request, call, browser, acknowledgePreview, workspace, runDirectory, tarball, nextTarball, useRuntime }) {
  const before = manifest(tarball)
  const after = manifest(nextTarball)
  assert.equal(before.name, bundle)
  assert.equal(after.name, bundle)
  assert.notEqual(before.engines.dsh, after.engines.dsh)
  assert.equal(cli('--version').trim(), before.engines.dsh)
  const patch = join(runDirectory, 'host-upgrade.overlay.yml')
  const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/roles-probe.mjs', import.meta.url))
  await writeFile(patch, JSON.stringify([
    { id: 'agent-default-model', config: { provider: 'atlas-phase-roles', model: 'atlas-fixture-roles' } },
    { insert: [{ id: 'atlas-host-upgrade-probe', name: fixture }] },
  ]), { flag: 'wx' })
  const add = file => cli('plugin', '--profile', 'web', 'add', file, '--registry=https://registry.npmjs.org')
  await start()
  await stop()
  add(tarball)
  let host = await start(patch)
  const installed = async () => (await call(host, 'pluginManager/listBundles')).find(row => row.name === bundle)
  assert.equal((await installed())?.version, before.version)

  const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
  const readHistory = () => call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 60 } })
  async function promptAndVerify(text, earlier) {
    await call(host, 'session/prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }] } })
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const { records } = await readHistory()
      const message = records.find(({ event }) => event.type === 'user/message' && JSON.stringify(event.data).includes(text))
      if (message && records.some(({ event }) => event.type === 'turn/end' && event.seq > message.event.seq && event.data.reason.kind === 'completed')) {
        const requests = await call(host, 'atlasRolesProbe/observed', { sessionId })
        assert.ok(requests.some(row => row.text.includes(text) && (earlier === undefined || row.text.includes(earlier))))
        return
      }
      await delay(100)
    }
    assert.fail(`The native session did not complete the fixture prompt: ${text}`)
  }
  await promptAndVerify(firstPrompt)
  await call(host, 'session/rename', { request: { sessionId, title: historyTitle } })
  await acknowledgePreview(host)
  const noteSettings = await call(host, 'settings/update', { ns: 'atlas-workbench', patch: { captureSaveDelayMs: 800 } })
  assert.equal(noteSettings.value.captureSaveDelayMs, 800)

  const fields = { title: noteTitle, text: 'Portable upgrade fixture', color: 'neutral', pinned: false, assets: [] }
  const firstNote = await call(host, 'atlasWorkbench/saveNote', { request: { ...fields, ifVersion: null } })
  const { attachmentId } = await call(host, 'atlasWorkbench/uploadImage', { id: firstNote.id, input: noteImage })
  const note = await call(host, 'atlasWorkbench/saveNote', { request: {
    ...fields, id: firstNote.id, ifVersion: firstNote.version, text: `${fields.text}\n\n![Fixture](atlas-image:${attachmentId})`,
  } })
  const fact = await call(host, 'atlasMemory/create', { request: {
    kind: 'fact', scope: { kind: 'personal' }, title: 'Atlas upgrade fact', text: 'The fixture exists across DSH versions.',
    source: { label: 'Synthetic owner', text: 'The fixture exists across DSH versions.' }, candidate: false,
  } })
  assert.equal(fact.ok, true, JSON.stringify(fact))
  const storedFact = (await call(host, 'atlasMemory/catalog')).entries.find(row => row.id === fact.value.id)
  assert.equal(storedFact?.status, 'confirmed')

  const resource = (method, args) => call(host, `atlasResources/${method}`, args)
  const roleProbe = (method, args) => call(host, `atlasRolesProbe/${method}`, args)
  const skillDocument = text => `---\nname: ${skillName}\ndescription: Verify a synthetic host upgrade.\n---\n\n${text}\n`
  const saveSkill = (text, previous) => resource('saveSkill', {
    request: { name: skillName, document: skillDocument(text), previous: previous === null ? null : skillDocument(previous) },
  })
  const saveCredential = stage => resource('saveSecret', { request: {
    id: mcpId, target: 'env', key: credentialVariable, value: `atlas-backup-local-${stage === 'before' ? 'source' : 'target'}`,
  } })
  const mcpEvents = join(runDirectory, 'host-upgrade-mcp-events.jsonl')
  await writeFile(mcpEvents, '', { flag: 'wx' })
  const readMcpEvents = async () => (await readFile(mcpEvents, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const mcpFixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/mcp-probe.mjs', import.meta.url))
  assert.equal(await saveSkill(originalSkillText, null), skillName)
  const credential = await saveCredential('before')
  const originalServer = await resource('saveServer', { request: { ifRevision: null, server: {
    id: mcpId, revision: 0, name: 'Host upgrade fixture MCP', namespace: 'atlas_fixture', enabled: true,
    transport: 'stdio', command: process.execPath, cwd: workspace, args: [mcpFixture, mcpEvents, 'portable-migration'], url: '',
    env: {}, envRefs: { [credentialVariable]: credential }, headers: {}, headerRefs: {},
  } } })
  const base = (await call(host, 'atlasRoles/catalog')).roles.find(role => role.id === 'atlas-role-standard')
  assert.ok(base)
  const role = await call(host, 'atlasRoles/save', { request: { ifRevision: null, role: {
    ...base, id: 'atlas-role-upgrade-fixture', revision: 0, name: 'Atlas upgrade fixture role',
    capabilities: ['read', 'skills'], skills: { mode: 'selected', names: [skillName] }, mcp: { mode: 'selected', names: [mcpId] },
  } } })
  const task = await call(host, 'schedule/create', { request: { title: jobTitle, prompt: 'Synthetic upgrade fixture',
    timing: { kind: 'after', after_seconds: 3600 }, target: { kind: 'new_once', create: { agentPreset: role.id } },
  } })

  async function assertNativeData() {
    const history = await readHistory()
    assert.match(JSON.stringify(history), /Native session saved before the DSH upgrade/u)
    assert.ok(JSON.stringify(history).includes(firstPrompt))
    const restoredTask = (await call(host, 'schedule/list', { request: {} })).items.find(row => row.id === task.id)
    assert.equal(restoredTask?.title, jobTitle)
    assert.equal(restoredTask.target.create.agentPreset, role.id)
  }
  async function assertAtlasData(expectedNote = note) {
    assert.deepEqual((await call(host, 'atlasWorkbench/catalog')).notes.find(row => row.id === note.id), expectedNote)
    assert.equal(await call(host, 'atlasWorkbench/imagePreview', { id: note.id, attachmentId }), `data:image/png;base64,${noteImage.data}`)
    assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries.find(row => row.id === fact.value.id), storedFact)
    assert.deepEqual((await call(host, 'atlasRoles/catalog')).roles.find(row => row.id === role.id), role)
    assert.ok((await call(host, 'agentPresets/list')).presets.some(row => row.id === role.id && row.broken === undefined))
    const { namespaces } = await call(host, 'settings/describe')
    assert.equal(namespaces.find(row => row.ns === 'atlas-workbench')?.value.captureSaveDelayMs, 800)
  }
  async function assertRoleResources(expectedSkillText, expectedServer, expectedCredential) {
    const catalog = await resource('catalog')
    const skill = catalog.skills.find(value => value.name === skillName)
    assert.ok(skill?.enabled)
    assert.equal(await resource('readSkill', { path: skill.path }), skillDocument(expectedSkillText))
    assert.deepEqual(catalog.servers.find(value => value.id === mcpId), expectedServer)
    const previousEvents = (await readMcpEvents()).length
    const agent = await roleProbe('start', { id: role.id })
    try {
      assert.ok((await roleProbe('readSkill', { ...agent, name: skillName }))?.includes(expectedSkillText))
      const result = await roleProbe('inspect', { ...agent, text: 'Invoke the managed fixture MCP tool after switching hosts' })
      assert.ok(result.tools.includes(mcpTool), JSON.stringify(result))
      assert.ok((await roleProbe('observed', agent)).some(row => row.text.includes('ATLAS_SCOPED_MCP_RESULT')))
    } finally { assert.equal(await roleProbe('close', agent), true) }
    const events = (await readMcpEvents()).slice(previousEvents)
    const calls = events.filter(row => row.event === 'tools/call')
    assert.equal(calls.length, 1)
    const starts = events.filter(row => row.event === 'start')
    assert.equal(starts.find(row => row.pid === calls[0].pid)?.credential, expectedCredential)
    assert.ok(starts.every(row => row.credential === expectedCredential))
  }
  async function assertIncompatibleAtlas() {
    const inactive = await request(host, 'atlasMemory/catalog')
    assert.ok(inactive.status === 404 || inactive.result?.error?.code === 'gateway/definition-unavailable', JSON.stringify(inactive))
    assert.match(host.diagnostics(), /@atlas-next\/dsh-atlas.*incompatible/iu)
  }
  await assertNativeData()
  await assertAtlasData()
  await assertRoleResources(originalSkillText, originalServer, 'source')
  console.log('The original runtime stored the Atlas data and ran the role with the managed Skill and MCP connection.')
  await stop()

  useRuntime('next')
  assert.equal(cli('--version').trim(), after.engines.dsh)
  host = await start(patch)
  await assertIncompatibleAtlas()
  await assertNativeData()
  console.log('The upgraded runtime skipped the incompatible Atlas bundle and read the native data.')
  await stop()

  add(nextTarball)
  host = await start(patch)
  assert.equal((await installed())?.version, after.version)
  await assertNativeData()
  await assertAtlasData()
  await assertRoleResources(originalSkillText, originalServer, 'source')
  await promptAndVerify(nextPrompt, firstPrompt)
  console.log('The replacement bundle read the existing Atlas data in the same profile.')

  const page = await browser.newPage({ locale: 'en-US' })
  try {
    await acknowledgePreview(host)
    await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }),
      dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
    await page.goto(host.launchUrl)
    await page.getByRole('button', { name: 'Quick note', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Memory library', exact: true }).click()
    await page.getByRole('region', { name: 'Memory and materials', exact: true }).waitFor()
  } finally { await page.close() }

  const updated = await call(host, 'atlasWorkbench/saveNote', { request: {
    ...fields, id: note.id, ifVersion: note.version, text: note.text + '\n\nUpdated after the DSH upgrade.',
  } })
  assert.equal(updated.version, note.version + 1)
  assert.equal(await saveSkill(updatedSkillText, originalSkillText), skillName)
  const rotated = await saveCredential('after')
  assert.notEqual(rotated, credential)
  const updatedServer = await resource('saveServer', { request: { ifRevision: originalServer.revision, server: {
    ...originalServer, envRefs: { [credentialVariable]: rotated },
  } } })
  await stop()
  host = await start(patch)
  await assertAtlasData(updated)
  await assertNativeData()
  await assertRoleResources(updatedSkillText, updatedServer, 'destination')
  console.log('The replacement bundle read the changes and used the rotated credential after restarting.')

  const backup = await call(host, 'atlasRecovery/createBackup')
  const backupDocument = await call(host, 'atlasRecovery/download', { id: backup.id })
  const archived = JSON.parse(backupDocument)
  assert.equal(archived.format, 'atlas-next-plugin-snapshot')
  await stop()
  const failing = await failingUpgrade(nextTarball, runDirectory)
  add(failing.tarball)
  const installedManifest = join(runDirectory, 'home', 'profiles', 'web', 'node_modules', bundle, 'package.json')
  assert.equal(JSON.parse(await readFile(installedManifest, 'utf8')).version, failing.version)
  host = await start(patch)
  assert.match(host.diagnostics(), new RegExp(startupFailure, 'u'))
  const inactiveWorkbench = await request(host, 'atlasWorkbench/catalog')
  assert.ok(inactiveWorkbench.status === 404 || inactiveWorkbench.result?.error?.code === 'gateway/definition-unavailable',
    JSON.stringify(inactiveWorkbench))
  await assertNativeData()
  await stop()
  assert.equal(JSON.parse(await readFile(installedManifest, 'utf8')).version, failing.version)
  add(nextTarball)
  host = await start(patch)
  assert.equal((await installed())?.version, after.version)
  assert.equal(await call(host, 'atlasRecovery/download', { id: backup.id }), backupDocument)
  await assertNativeData()
  await assertAtlasData(updated)
  await assertRoleResources(updatedSkillText, updatedServer, 'destination')
  console.log('The upgraded workbench failed to load while native DSH stayed available. Reinstalling the previous tarball recovered Atlas and its backup.')
  const futureArchive = JSON.stringify({ ...archived, version: archived.version + 1 })
  const expectedDigest = createHash('sha256').update(futureArchive).digest('hex')
  const recoveryBefore = await call(host, 'atlasRecovery/status')
  const preview = await request(host, 'atlasRecovery/preview', { request: { document: futureArchive } })
  assert.equal(preview.result?.error?.details?.code, 'invalid-backup')
  const restore = await request(host, 'atlasRecovery/restore', { request: { document: futureArchive, expectedDigest } })
  assert.equal(restore.result?.error?.details?.code, 'invalid-backup')
  assert.deepEqual(await call(host, 'atlasRecovery/status'), recoveryBefore)
  await assertAtlasData(updated)
  await stop()

  useRuntime('original')
  assert.equal(cli('--version').trim(), before.engines.dsh)
  host = await start(patch)
  await assertIncompatibleAtlas()
  await assertNativeData()
  await stop()
  add(tarball)
  host = await start(patch)
  assert.equal((await installed())?.version, before.version)
  await assertNativeData()
  await assertAtlasData(updated)
  await assertRoleResources(updatedSkillText, updatedServer, 'destination')
  await promptAndVerify(returnPrompt, nextPrompt)

  console.log(JSON.stringify({ before: { dsh: before.engines.dsh, atlas: before.version },
    after: { dsh: after.engines.dsh, atlas: after.version }, incompatibleBundleSkipped: true, sameHome: true,
    nativeHistoryAndAutomation: true, nativeSessionResumed: true, noteAndImage: true, fact: true, customRole: true, pluginSetting: true,
    browserContributions: true, editedNoteReadAfterRestart: true, originalPairReinstalled: true,
    newerDataReadableAfterReturn: true, nativeSessionResumedAfterReturn: true,
    installedUpgradeFailedToLoad: true, nativeDataReadableDuringFailure: true,
    coldCliRollbackRestoredData: true, backupUnchanged: true, futureArchiveRefusedBeforeWrites: true,
    managedSkillReadByRoleAcrossVersions: true, managedMcpCalledAcrossVersions: true, rotatedMcpCredentialUsedAfterReturn: true }, null, 2))
}
