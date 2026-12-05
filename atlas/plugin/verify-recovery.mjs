import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const endpoint = 'atlasRecovery/'
const title = 'Atlas portable archive fixture'
const botId = 'fixture-backup-bot'
const roleId = 'atlas-role-backup-fixture'
const skillName = 'portable-fixture-skill'
const disabledSkillName = 'portable-disabled-skill'
const localMcpId = 'backup-local-mcp'
const httpMcpId = 'backup-http-mcp'
const skillBody = name => `---\nname: ${name}\ndescription: Backup fixture\n---\n\nEvidence for ${name}.\n`
const digest = document => createHash('sha256').update(document).digest('hex')
const recoveryProbe = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/recovery-probe.mjs', import.meta.url))
const png = {
  mediaType: 'image/png', name: 'archive.png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC',
}

async function openBackupSettings(page, host) {
  await page.goto(host.launchUrl)
  const startDialog = page.getByRole('dialog', { name: 'Get started', exact: true })
  await startDialog.waitFor({ timeout: 15000 }).catch(error => { if (error.name !== 'TimeoutError') throw error })
  if (await startDialog.isVisible()) await startDialog.getByRole('button', { name: 'Close', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  const account = page.getByRole('button', { name: 'Account menu', exact: true })
  const settingsEntry = page.getByRole('menuitem', { name: 'Settings', exact: true })
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      if (!(await settings.isVisible())) {
        if (!(await settingsEntry.isVisible())) await account.click()
        await settingsEntry.click({ timeout: 5000 })
      }
      await settings.getByRole('button', { name: 'Atlas backup', exact: true }).click({ timeout: 5000 })
      return settings.getByRole('region', { name: 'Atlas backup', exact: true })
    } catch (error) { if (error.name !== 'TimeoutError' || attempt === 3) throw error }
  }
}

/** 用原版验证独立 Atlas 备份、自动轮换及冲突安全的续办。 */
export async function verifyRecovery(context) {
  const traffic = []
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') { response.writeHead(405).end(); return }
    const destination = request.headers.authorization === 'Bearer atlas-backup-http-target'
    const scope = request.headers['x-atlas-fixture']
    if (!destination || scope !== 'portable') { traffic.push({ destination, scope }); response.writeHead(401).end(); return }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const message = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    traffic.push({ destination, scope, method: message.method })
    if (message.id === undefined) { response.writeHead(202).end(); return }
    const results = {
      initialize: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'Atlas migration HTTP fixture', version: '1' } },
      'tools/list': { tools: [{ name: 'read_fixture', description: 'Read synthetic evidence', inputSchema: { type: 'object' } }] },
      'tools/call': message.params?.name === 'read_fixture'
        ? { content: [{ type: 'text', text: 'ATLAS_RECOVERED_HTTP_RESULT' }] } : undefined,
    }
    const result = results[message.method]
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...(result === undefined
      ? { error: { code: -32601, message: 'Unknown fixture method' } } : { result }) }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try { await verifyRecoveryArchive(context, { url: `http://127.0.0.1:${server.address().port}/mcp`, traffic }) }
  finally { await new Promise((resolve, reject) => { server.close(error => { if (error) reject(error); else resolve() }) }) }
}

async function verifyRecoveryArchive({ browser, start, stop, cli, request, call, tarball, runDirectory, redact, acknowledgePreview, useTestHome }, http) {
  const home = join(runDirectory, 'home')
  const directory = join(runDirectory, 'exports')
  const patch = join(runDirectory, 'recovery.overlay.yml')
  const preferences = { directory, automatic: false, intervalHours: 1, keepCount: 1 }
  await writeFile(patch, JSON.stringify([
    { id: 'atlas-recovery', config: { home, maxBackupBytes: 8388608, pollIntervalMs: 250, defaults: preferences } },
    { insert: [{ id: 'atlas-recovery-probe', name: recoveryProbe }] },
  ]), { flag: 'wx' })
  await start()
  await stop()
  cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  let host = await start(patch)
  const recovery = (method, args = {}) => call(host, endpoint + method, args)
  const roles = () => call(host, 'atlasRoles/catalog')
  const saveRole = (role, ifRevision) => call(host, 'atlasRoles/save', { request: { role, ifRevision } })
  const resources = () => call(host, 'atlasResources/catalog')
  const saveServer = (server, ifRevision) => call(host, 'atlasResources/saveServer', { request: { server, ifRevision } })
  const mcpEventsPath = join(runDirectory, 'mcp-child-events.jsonl')
  await writeFile(mcpEventsPath, '')
  const mcpEvents = async () => (await readFile(mcpEventsPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line))
  assert.equal((await request(host, endpoint + 'status', {}, false)).status, 401)
  assert.equal(await call(host, 'atlasRecoveryProbe/seed'), true)
  await writeFile(join(home, '.env'), 'ATLAS_BACKUP_ENV_FIXTURE=outside-the-format\n', { flag: 'wx' })
  const note = { title, text: 'Selected Atlas material', color: 'neutral', pinned: false, assets: [] }
  const saved = await call(host, 'atlasWorkbench/saveNote', { request: { ...note, ifVersion: null } })
  const uploaded = await call(host, 'atlasWorkbench/uploadImage', { id: saved.id, input: png })
  const edited = await call(host, 'atlasWorkbench/saveNote', { request: { ...note, id: saved.id, ifVersion: saved.version,
    text: note.text + `\n\n![Fixture](atlas-image:${uploaded.attachmentId})` } })
  assert.equal(edited.images[0].attachmentId, uploaded.attachmentId)
  const memory = await call(host, 'atlasMemory/create', { request: {
    kind: 'fact', scope: { kind: 'personal' }, title, text: 'Portable memory fact',
    source: { label: 'Fixture', text: 'Portable memory fact' }, candidate: false,
  } })
  assert.equal(memory.ok, true)
  const starter = (await roles()).roles.find(role => role.id === 'atlas-role-standard')
  const localSkill = join(runDirectory, 'source-skill', skillName)
  await mkdir(join(localSkill, 'assets'), { recursive: true })
  await writeFile(join(localSkill, 'SKILL.md'), skillBody(skillName))
  const sample = Buffer.from([0, 127, 255, 84])
  await writeFile(join(localSkill, 'assets', 'sample.bin'), sample)
  const script = '#!/bin/sh\nexit 0\n'
  await writeFile(join(localSkill, 'fixture.sh'), script)
  await chmod(join(localSkill, 'fixture.sh'), 0o755)
  const skillPreview = await call(host, 'atlasResources/previewSkillImport', { path: localSkill })
  assert.equal(skillPreview.name, skillName)
  assert.equal(await call(host, 'atlasResources/importSkill', { path: localSkill, expectedFingerprint: skillPreview.fingerprint }), skillName)
  await call(host, 'atlasResources/saveSkill', { request: { name: disabledSkillName, document: skillBody(disabledSkillName), previous: null } })
  await call(host, 'atlasResources/setSkillEnabled', { request: { name: disabledSkillName, enabled: false } })
  const foreignRoot = join(runDirectory, 'foreign-skill-source')
  await mkdir(join(foreignRoot, 'fixture-external'), { recursive: true })
  await writeFile(join(foreignRoot, 'fixture-external', 'SKILL.md'), skillBody('fixture-external'))
  await call(host, 'atlasResources/setDirectories', { directories: [foreignRoot] })
  const localServer = await saveServer({ id: localMcpId, revision: 0, name: 'Portable stdio MCP', namespace: 'backup_stdio',
    transport: 'stdio', enabled: true, command: process.execPath, cwd: join(runDirectory, 'workspace'),
    args: [fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/mcp-probe.mjs', import.meta.url)), mcpEventsPath, 'portable-migration'], url: '',
    env: { ATLAS_MCP_REGION: 'portable-region' }, envRefs: { ATLAS_MCP_BACKUP_TOKEN: 'ATLAS_BACKUP_STDIO_REF' },
    headers: {}, headerRefs: {} }, null)
  const inline = new URL(http.url)
  inline.username = 'fixture-source-user'
  inline.password = 'fixture-source-password'
  inline.searchParams.set('access_token', 'fixture-source-query-secret')
  inline.searchParams.set('scope', 'portable')
  inline.hash = 'fixture-source-fragment'
  const httpServer = await saveServer({ id: httpMcpId, revision: 0, name: 'Portable HTTP MCP', namespace: 'backup_http',
    transport: 'streamable-http', enabled: false, command: '', cwd: '', args: [], url: inline.href,
    env: {}, envRefs: {}, headers: { 'X-Atlas-Fixture': 'portable' }, headerRefs: { Authorization: 'ATLAS_BACKUP_HTTP_REF' } }, null)
  const updatedStarter = await saveRole({ ...starter, prompt: 'Restored starter guidance' }, starter.revision)
  const savedRole = await saveRole({ ...starter, id: roleId, revision: 0, name: 'Recovery fixture role',
    prompt: 'Restored custom guidance', delegates: [updatedStarter.id], skills: { mode: 'selected', names: [skillName] },
    mcp: { mode: 'selected', names: [localServer.id, httpServer.id] } }, null)
  const disabledRole = await saveRole({ ...savedRole, id: 'atlas-role-backup-disabled', revision: 0,
    name: 'Disabled recovery fixture role', enabled: false }, null)
  assert.equal((await call(host, 'atlasChannels/putNode', { request: { ifRevision: null, node: {
    id: botId, revision: 0, enabled: true, autostart: false, desired: 'stopped', transport: 'abp',
    platform: 'qq_official_webhook', name: 'Backup fixture Bot', cwd: join(runDirectory, 'workspace'),
    agentPreset: savedRole.id, permissionPreset: 'workspace-write', provider: 'backup-fixture', model: 'backup-only',
    persona: '', toolAllow: null, apiOrigin: 'http://127.0.0.1:1', tokenOrigin: 'http://127.0.0.1:1',
    appId: 'backup-fixture', publicKey: '', receiveId: '', maxInflight: 1,
  } } })).ok, true)
  await call(host, 'atlasCosts/addPrice', { request: { provider: 'backup-fixture', model: 'backup-only',
    currency: 'CNY', inputMicroPerMillion: 1000000, outputMicroPerMillion: 2000000,
    cacheReadMicroPerMillion: 0, cacheWriteMicroPerMillion: 0 } })
  const initial = await recovery('status')
  assert.equal(initial.preferences.automatic, false)
  assert.equal(initial.records.length, 0)
  const blockedDirectory = await request(host, endpoint + 'configure', { request: {
    preferences: { ...preferences, directory: join(home, 'storages') }, revision: initial.revision,
  } })
  assert.equal(blockedDirectory.result.error.details.code, 'directory')
  assert.deepEqual((await recovery('status')).preferences, initial.preferences)
  const created = await recovery('createBackup')
  const raw = await recovery('download', { id: created.id })
  const document = JSON.parse(raw)
  assert.equal(document.format, 'atlas-next-plugin-snapshot')
  assert.deepEqual(document.settings, [])
  assert.doesNotMatch(raw, /ATLAS_BACKUP_ENV_FIXTURE|portable-recovery-fixture-value/u)
  const byPath = new Map(document.files.map(row => [row.path, row]))
  assert.equal(byPath.size, 12)
  for (const name of ['memory', 'mcp', 'roles', 'skills', 'workbench', 'channels', 'costs']) assert.ok(byPath.has(`storages/${name}.json`))
  const readText = path => Buffer.from(byPath.get(path).data, 'base64').toString('utf8')
  assert.match(readText('storages/memory.json'), /Portable memory fact/u)
  assert.match(readText('storages/workbench.json'), /Atlas portable archive fixture/u)
  assert.match(readText('storages/channels.json'), /fixture-backup-bot/u)
  assert.match(readText('storages/costs.json'), /backup-only/u)
  const mcpArchiveText = readText('storages/mcp.json')
  const mcpArchive = JSON.parse(mcpArchiveText)
  assert.doesNotMatch(mcpArchiveText, /atlas-backup-local-source|atlas-backup-http-source|fixture-source-(?:user|password|query-secret|fragment)/u)
  assert.deepEqual(mcpArchive.servers.find(server => server.id === localServer.id), { ...localServer, enabled: false })
  assert.deepEqual(mcpArchive.servers.find(server => server.id === httpServer.id), { ...httpServer, url: http.url + '?scope=portable' })
  assert.deepEqual(JSON.parse(readText('storages/skills.json')).skills, [
    { name: disabledSkillName, enabled: false, executable: [] },
    { name: skillName, enabled: true, executable: [{ path: 'fixture.sh', mode: 0o111 }] },
  ])
  assert.equal(readText(`managed-skills/${skillName}/SKILL.md`), skillBody(skillName))
  assert.deepEqual(Buffer.from(byPath.get(`managed-skills/${skillName}/assets/sample.bin`).data, 'base64'), sample)
  assert.ok(![...byPath.keys()].some(path => path.includes('fixture-external')))
  const roleArchive = JSON.parse(readText('storages/roles.json'))
  assert.deepEqual(roleArchive.roles.find(role => role.id === savedRole.id), savedRole)
  assert.deepEqual(roleArchive.roles.find(role => role.id === starter.id), updatedStarter)
  assert.ok(!roleArchive.roles.some(role => role.id === 'browser' || role.id === 'standard'))
  const attachment = byPath.get(`attachments/${uploaded.attachmentId.slice('sha256:'.length)}`)
  assert.ok(Buffer.from(attachment.data, 'base64').byteLength > 0)
  const guest = await request(host, 'atlasRecoveryProbe/guest', { id: created.id })
  assert.equal(guest.result.ok, false)
  assert.equal(guest.result.error.details.code, 'owner-required')

  const preview = await recovery('preview', { request: { document: raw } })
  assert.equal(preview.files, 12)
  assert.equal(preview.categories.find(row => row.name === 'managed-skills').files, 4)
  assert.equal(preview.sessions, 0)
  assert.equal(preview.digest, createHash('sha256').update(raw).digest('hex'))
  document.files[0].digest = '0'.repeat(64)
  const bad = await request(host, endpoint + 'preview', { request: { document: JSON.stringify(document) } })
  assert.equal(bad.result.error.details.code, 'invalid-backup')
  const tamperedMcp = JSON.parse(raw)
  const tamperedMcpFile = tamperedMcp.files.find(row => row.path === 'storages/mcp.json')
  const enabledArchive = JSON.stringify({ ...mcpArchive, servers: mcpArchive.servers.map(server => ({ ...server, enabled: true })) })
  tamperedMcpFile.data = Buffer.from(enabledArchive).toString('base64')
  tamperedMcpFile.digest = digest(enabledArchive)
  assert.equal((await request(host, endpoint + 'preview', { request: { document: JSON.stringify(tamperedMcp) } }))
    .result.error.details.code, 'invalid-backup')
  const traversal = JSON.parse(raw)
  traversal.files.find(row => row.path === `managed-skills/${skillName}/fixture.sh`).path = `managed-skills/${skillName}/../escape.sh`
  assert.equal((await request(host, endpoint + 'preview', { request: { document: JSON.stringify(traversal) } }))
    .result.error.details.code, 'invalid-backup')
  const wrongData = JSON.parse(raw)
  const invalidMemory = wrongData.files.find(row => row.path === 'storages/memory.json')
  invalidMemory.data = Buffer.from('{}').toString('base64')
  invalidMemory.digest = createHash('sha256').update('{}').digest('hex')
  const incompatible = await request(host, endpoint + 'preview', { request: { document: JSON.stringify(wrongData) } })
  assert.equal(incompatible.result.error.details.code, 'invalid-backup')
  const duplicateData = JSON.parse(raw)
  const duplicateRoles = duplicateData.files.find(row => row.path === 'storages/roles.json')
  const duplicateText = JSON.stringify({ ...roleArchive, roles: [...roleArchive.roles, savedRole] })
  duplicateRoles.data = Buffer.from(duplicateText).toString('base64')
  duplicateRoles.digest = digest(duplicateText)
  assert.equal((await request(host, endpoint + 'preview', { request: { document: JSON.stringify(duplicateData) } }))
    .result.error.details.code, 'invalid-backup')
  const reservedData = JSON.parse(raw)
  const reservedRoles = reservedData.files.find(row => row.path === 'storages/roles.json')
  const reservedText = JSON.stringify({ ...roleArchive, roles: [...roleArchive.roles, { ...savedRole, id: 'standard' }] })
  reservedRoles.data = Buffer.from(reservedText).toString('base64')
  reservedRoles.digest = digest(reservedText)
  const reservedDocument = JSON.stringify(reservedData)
  const reserved = await request(host, endpoint + 'restore', { request: {
    document: reservedDocument, expectedDigest: digest(reservedDocument),
  } })
  assert.equal(reserved.result.error.details.code, 'import-conflict')
  assert.equal((await roles()).defaultId, 'standard')
  const blocked = await request(host, endpoint + 'restore', { request: { id: created.id, expectedDigest: '0'.repeat(64) } })
  assert.equal(blocked.result.error.details.code, 'invalid-backup')
  const later = await call(host, 'atlasMemory/create', { request: { kind: 'fact', scope: { kind: 'personal' },
    title: 'Existing target difference', text: 'Do not overwrite this memory', candidate: false,
    source: { label: 'Fixture', text: 'Do not overwrite this memory' } } })
  assert.equal(later.ok, true)
  const conflict = await request(host, endpoint + 'restore', { request: { id: created.id, expectedDigest: preview.digest } })
  assert.equal(conflict.result.error.details.code, 'import-conflict')
  assert.equal((await recovery('status')).pendingRestore, false)
  assert.equal((await recovery('status')).pendingImport, false)
  assert.ok((await call(host, 'atlasMemory/catalog')).entries.some(row => row.id === later.value.id))
  assert.ok(!(await recovery('status')).records.some(row => row.kind === 'safety'))

  await recovery('configure', { request: { preferences, revision: initial.revision } })
  await stop()
  host = await start()
  assert.equal(await recovery('download', { id: created.id }), raw)
  await acknowledgePreview(host)
  const page = await browser.newPage({ locale: 'en-US' })
  const errors = []
  const warnings = []
  const clientResources = []
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/plugins/') && url.pathname.includes('atlas')) clientResources.push([url.pathname, response.status()])
  })
  page.on('pageerror', error => errors.push(redact(error.message)))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(redact(message.text()))
    if (message.type() === 'warning') warnings.push(redact(message.text()))
  })
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Preview Notice', exact: true }), dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
  try {
    const pane = await openBackupSettings(page, host)
    await pane.getByRole('button', { name: 'Review Atlas backup', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Review Atlas archive', exact: true })
    await dialog.getByText('Atlas data', { exact: true }).waitFor()
    await dialog.getByText('Attachments', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Import Atlas data', exact: true }).isDisabled(), true)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).last().click()
    const downloadPromise = page.waitForEvent('download')
    await pane.getByRole('button', { name: /^Download /u }).click()
    const download = await downloadPromise
    assert.equal(await readFile(await download.path(), 'utf8'), raw)
    await pane.getByRole('button', { name: 'Back up now', exact: true }).click()
    await pane.getByRole('button', { name: 'Review Atlas backup', exact: true }).nth(1).waitFor()
    assert.deepEqual(errors, [])
  } catch (error) {
    const clientLoaded = await page.evaluate(() => JSON.stringify(window.__DSH_BOOT__ ?? {}).includes('@atlas-next/dsh-atlas'))
    throw new Error(redact(`${JSON.stringify({ errors, warnings, clientLoaded, clientResources })}\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
  } finally { await page.close() }

  await recovery('configure', { request: { preferences: { ...preferences, automatic: true }, revision: initial.revision } })
  await stop()
  const validOld = 'atlas-next-automatic-1-aa.json', invalidOld = 'atlas-next-automatic-2-bb.json'
  await writeFile(join(directory, validOld), raw)
  await writeFile(join(directory, invalidOld), 'corrupt')
  const statePath = join(home, 'recovery', 'plugin-preferences.json')
  const state = JSON.parse(await readFile(statePath, 'utf8'))
  await writeFile(statePath, JSON.stringify({ ...state, nextBackupAt: 0 }))
  host = await start(patch)
  let report
  for (let index = 0; index < 40; index++) {
    report = await recovery('status')
    if (report.nextBackupAt > 0 && report.automaticState === 'scheduled') break
    await delay(250)
  }
  assert.ok(report.nextBackupAt > 0)
  assert.equal(report.records.filter(row => row.kind === 'automatic' && row.valid).length, 1)
  assert.ok(!report.records.some(row => row.id === validOld))
  assert.ok(report.records.some(row => row.id === invalidOld && !row.valid))
  assert.equal(report.records.filter(row => row.kind === 'manual').length, 2)
  await stop()
  host = await start()
  assert.ok((await recovery('status')).records.some(row => row.id === created.id))
  assert.equal((await call(host, 'pluginManager/removeBundle', { name: bundle })).application, 'applied')
  assert.equal((await request(host, endpoint + 'status')).result?.error?.code, 'gateway/definition-unavailable')
  assert.equal(await readFile(join(directory, created.id), 'utf8'), raw)

  await stop()
  const sourceMcpEvents = await mcpEvents()
  const destination = await useTestHome('import-home')
  host = await start()
  const { sessionId } = await call(host, 'session/create', { request: { cwd: join(runDirectory, 'workspace') } })
  await call(host, 'session/rename', { request: { sessionId, title: 'Existing destination conversation' } })
  await stop()
  cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  const importPatch = join(runDirectory, 'import.overlay.yml')
  await writeFile(importPatch, JSON.stringify([{ insert: [
    { id: 'atlas-recovery-probe', name: recoveryProbe },
    { id: 'atlas-roles-probe', name: fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/roles-probe.mjs', import.meta.url)) },
  ] }]), { flag: 'wx' })
  host = await start(importPatch)
  await call(host, 'atlasRecoveryProbe/seedDestination')
  const transfer = JSON.parse(raw)
  const channels = transfer.files.find(file => file.path === 'storages/channels.json')
  const channelData = JSON.parse(Buffer.from(channels.data, 'base64').toString('utf8'))
  channelData.state.nodes[0].desired = 'running'
  channelData.state.nodes[0].autostart = true
  const channelText = JSON.stringify(channelData)
  channels.data = Buffer.from(channelText).toString('base64')
  channels.digest = digest(channelText)
  const documentToImport = JSON.stringify(transfer)
  const importRequest = { document: documentToImport, expectedDigest: digest(documentToImport) }
  const guestImport = await request(host, 'atlasRecoveryProbe/guestRestore', { request: importRequest })
  assert.equal(guestImport.result.error.details.code, 'owner-required')
  const collision = await saveServer({ ...localServer, id: 'destination-namespace-owner', enabled: false, revision: 0 }, null)
  assert.equal((await request(host, endpoint + 'restore', { request: importRequest })).result.error.details.code, 'import-conflict')
  assert.deepEqual((await resources()).servers, [collision])
  assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries, [])
  await call(host, 'atlasResources/deleteServer', { id: collision.id })
  const malformed = JSON.parse(documentToImport)
  const malformedFile = malformed.files.find(row => row.path === `managed-skills/${skillName}/SKILL.md`)
  const invalidBody = '# No front matter'
  malformedFile.data = Buffer.from(invalidBody).toString('base64')
  malformedFile.digest = digest(invalidBody)
  const malformedDocument = JSON.stringify(malformed)
  assert.equal((await request(host, endpoint + 'restore', { request: {
    document: malformedDocument, expectedDigest: digest(malformedDocument),
  } })).result.error.details.code, 'invalid-backup')
  assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries, [])
  const conflictingSkill = skillBody(skillName) + 'Keep the destination copy.\n'
  await call(host, 'atlasResources/saveSkill', { request: { name: skillName, document: conflictingSkill, previous: null } })
  assert.equal((await request(host, endpoint + 'restore', { request: importRequest })).result.error.details.code, 'import-conflict')
  assert.equal(await readFile(join(destination, 'managed-skills', skillName, 'SKILL.md'), 'utf8'), conflictingSkill)
  assert.equal((await recovery('status')).pendingImport, false)
  assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries, [])
  await call(host, 'atlasResources/deleteSkill', { request: { name: skillName, previous: conflictingSkill } })
  const destinationExternal = join(runDirectory, 'destination-external')
  await mkdir(join(destinationExternal, skillName), { recursive: true })
  await writeFile(join(destinationExternal, skillName, 'SKILL.md'), conflictingSkill)
  await call(host, 'atlasResources/setDirectories', { directories: [destinationExternal] })
  assert.equal((await request(host, endpoint + 'restore', { request: importRequest })).result.error.details.code, 'import-conflict')
  assert.equal(await readFile(join(destinationExternal, skillName, 'SKILL.md'), 'utf8'), conflictingSkill)
  assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries, [])
  await call(host, 'atlasResources/setDirectories', { directories: [] })
  const destinationRole = await saveRole({ ...savedRole, prompt: 'Keep the destination guidance' }, null)
  const roleConflict = await request(host, endpoint + 'restore', { request: importRequest })
  assert.equal(roleConflict.result.error.details.code, 'import-conflict')
  assert.deepEqual((await roles()).roles.find(role => role.id === savedRole.id), destinationRole)
  assert.deepEqual((await call(host, 'atlasMemory/catalog')).entries, [])
  assert.equal((await recovery('status')).pendingImport, false)
  await call(host, 'atlasRoles/deleteRole', { id: savedRole.id })

  await call(host, 'atlasRecoveryProbe/interruptBeforeWorkbench')
  const interrupted = await request(host, endpoint + 'restore', { request: importRequest })
  assert.equal(interrupted.result.error.details.code, 'import-incomplete')
  assert.equal((await recovery('status')).pendingImport, true)
  assert.deepEqual((await call(host, 'atlasWorkbench/catalog')).notes, [])
  assert.ok((await call(host, 'atlasMemory/catalog')).entries.some(row => row.id === memory.value.id))
  assert.deepEqual(await readFile(join(destination, 'managed-skills', skillName, 'assets', 'sample.bin')), sample)
  assert.equal((await resources()).servers.find(server => server.id === localServer.id)?.enabled, false)
  assert.deepEqual(await mcpEvents(), sourceMcpEvents)
  assert.deepEqual(http.traffic, [])
  assert.deepEqual((await roles()).roles.find(role => role.id === savedRole.id), savedRole)
  const safety = (await recovery('status')).records.find(row => row.kind === 'safety')
  assert.ok(safety?.valid)
  const pendingPath = join(destination, 'recovery', 'pending-plugin-import.json')
  assert.equal(JSON.parse(await readFile(pendingPath, 'utf8')).digest, importRequest.expectedDigest)

  await stop()
  host = await start()
  assert.equal((await recovery('status')).pendingImport, true)
  const otherArchive = await request(host, endpoint + 'restore', { request: { document: raw, expectedDigest: digest(raw) } })
  assert.equal(otherArchive.result.error.details.code, 'import-incomplete')
  await acknowledgePreview(host)
  const destinationPage = await browser.newPage({ locale: 'en-US' })
  try {
    const pane = await openBackupSettings(destinationPage, host)
    await pane.getByRole('button', { name: 'Review unfinished import', exact: true }).click()
    const dialog = destinationPage.getByRole('dialog', { name: 'Review Atlas archive', exact: true })
    await dialog.getByRole('checkbox', { name: 'I trust this archive and want to import its Atlas data.' }).check()
    await dialog.getByRole('button', { name: 'Import Atlas data', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await pane.getByRole('button', { name: 'Review unfinished import', exact: true }).waitFor({ state: 'hidden' })
  } catch (error) {
    throw new Error(redact(`${await destinationPage.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
  } finally { await destinationPage.close() }

  assert.equal((await recovery('status')).pendingImport, false)
  assert.deepEqual((await recovery('status')).records.filter(row => row.kind === 'safety').map(row => row.id), [safety.id])
  await stop()
  host = await start(importPatch)
  const restoredNote = (await call(host, 'atlasWorkbench/catalog')).notes.find(row => row.id === edited.id)
  assert.equal(restoredNote.text, edited.text)
  assert.equal(await call(host, 'atlasRecoveryProbe/image', { ref: restoredNote.images[0] }), attachment.data)
  assert.ok((await call(host, 'atlasMemory/catalog')).entries.some(row => row.id === memory.value.id))
  const restoredBot = (await call(host, 'atlasChannels/catalog')).nodes.find(row => row.id === botId)
  assert.equal(restoredBot.desired, 'stopped')
  assert.equal(restoredBot.autostart, false)
  assert.equal(restoredBot.agentPreset, savedRole.id)
  const restoredRoles = await roles()
  assert.equal(restoredRoles.defaultId, 'standard')
  assert.deepEqual(restoredRoles.roles.find(role => role.id === savedRole.id), savedRole)
  assert.deepEqual(restoredRoles.roles.find(role => role.id === updatedStarter.id), updatedStarter)
  assert.deepEqual(restoredRoles.roles.find(role => role.id === disabledRole.id), disabledRole)
  const { presets } = await call(host, 'agentPresets/list')
  assert.ok(!presets.some(role => role.id === disabledRole.id))
  const available = presets.find(role => role.id === savedRole.id)
  assert.equal(available?.name, savedRole.name)
  assert.equal(available.broken, undefined)
  const importedMcp = (await resources()).servers
  for (const { id } of [localServer, httpServer]) {
    const restored = importedMcp.find(server => server.id === id)
    assert.deepEqual(restored, mcpArchive.servers.find(server => server.id === id))
    const checked = await call(host, 'atlasResources/testServer', { id })
    assert.equal(checked.check.failure, 'credentials')
  }
  assert.deepEqual(await mcpEvents(), sourceMcpEvents)
  assert.deepEqual(http.traffic, [])
  assert.equal(await call(host, 'atlasRecoveryProbe/bindDestinationMcp'), true)
  for (const server of importedMcp) await saveServer({ ...server, enabled: true }, server.revision)
  assert.deepEqual(await mcpEvents(), sourceMcpEvents)
  assert.deepEqual(http.traffic, [])
  const roleSession = await call(host, 'atlasRolesProbe/start', { id: savedRole.id })
  try {
    const restoredSkillUse = await call(host, 'atlasRolesProbe/inspect', { ...roleSession, text: 'Exercise the restored role' })
    assert.ok(restoredSkillUse.skills.includes(skillName))
    assert.ok(!restoredSkillUse.skills.includes(disabledSkillName))
    assert.ok(restoredSkillUse.tools.includes('mcp__backup_stdio__echo'), JSON.stringify(restoredSkillUse.tools))
    assert.ok(restoredSkillUse.tools.includes('mcp__backup_http__read_fixture'), JSON.stringify(restoredSkillUse.tools))
    assert.match(await call(host, 'atlasRolesProbe/readSkill', { ...roleSession, name: skillName }), /Evidence for portable-fixture-skill/u)
    await call(host, 'atlasRolesProbe/inspect', { ...roleSession, text: 'Invoke the restored stdio MCP tool' })
    await call(host, 'atlasRolesProbe/inspect', { ...roleSession, text: 'Invoke the restored HTTP MCP tool' })
    const requests = await call(host, 'atlasRolesProbe/observed', roleSession)
    assert.ok(requests.some(request => request.text.includes(savedRole.prompt)))
    for (const result of ['ATLAS_SCOPED_MCP_RESULT', 'ATLAS_RECOVERED_HTTP_RESULT']) {
      assert.ok(requests.some(request => request.text.includes(result)), `The restored role did not receive ${result}`)
    }
  } finally { assert.equal(await call(host, 'atlasRolesProbe/close', roleSession), true) }
  const targetMcpEvents = (await mcpEvents()).slice(sourceMcpEvents.length)
  const stdioCalls = targetMcpEvents.filter(event => event.event === 'tools/call')
  assert.equal(stdioCalls.length, 1)
  assert.ok(targetMcpEvents.some(event => event.event === 'start' && event.pid === stdioCalls[0].pid && event.credential === 'destination'))
  assert.deepEqual(http.traffic.filter(event => event.method === 'tools/call'), [{ destination: true, scope: 'portable', method: 'tools/call' }])
  console.log('The restored role invoked stdio and HTTP MCP with destination credentials and received both results.')
  const ordinary = await call(host, 'atlasRolesProbe/start', { id: 'standard' })
  try {
    assert.equal(await call(host, 'atlasRolesProbe/readSkill', { ...ordinary, name: disabledSkillName }), null)
  } finally { assert.equal(await call(host, 'atlasRolesProbe/close', ordinary), true) }
  assert.equal((await stat(join(destination, 'managed-skills', skillName, 'fixture.sh'))).mode & 0o111, 0o111)
  assert.ok((await call(host, 'atlasCosts/catalog')).prices.some(row => row.model === 'backup-only'))
  assert.equal(await call(host, 'atlasRecoveryProbe/unchangedCredential'), true)
  const events = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 50 } })
  assert.match(JSON.stringify(events), /Existing destination conversation/u)

  const legacy = JSON.parse(raw)
  legacy.appVersion = '0.1.0-alpha.26'
  legacy.files = legacy.files.filter(row => row.path !== 'storages/mcp.json')
  const legacySkillsDocument = JSON.stringify(legacy)
  assert.equal((await recovery('preview', { request: { document: legacySkillsDocument } })).files, 11)
  await recovery('restore', { request: { document: legacySkillsDocument, expectedDigest: digest(legacySkillsDocument) } })
  assert.ok((await resources()).servers.every(server => server.enabled))

  legacy.appVersion = '0.1.0-alpha.25'
  legacy.files = legacy.files.filter(row => row.path !== 'storages/skills.json' && !row.path.startsWith('managed-skills/'))
  const legacyRolesDocument = JSON.stringify(legacy)
  assert.equal((await recovery('preview', { request: { document: legacyRolesDocument } })).files, 6)
  await recovery('restore', { request: { document: legacyRolesDocument, expectedDigest: digest(legacyRolesDocument) } })

  legacy.appVersion = '0.1.0-alpha.24'
  legacy.files = legacy.files.filter(row => row.path !== 'storages/roles.json')
  const legacyDocument = JSON.stringify(legacy)
  assert.equal((await recovery('preview', { request: { document: legacyDocument } })).files, 5)
  await recovery('restore', { request: { document: legacyDocument, expectedDigest: digest(legacyDocument) } })
  assert.deepEqual((await roles()).roles.find(role => role.id === savedRole.id), savedRole)
  assert.equal(await readFile(join(destination, 'managed-skills', skillName, 'fixture.sh'), 'utf8'), script)

  console.log(JSON.stringify({ installed: true, ownerOnly: true, portableDomains: true, noteAttachment: true,
    tamperedBackupRejected: true, conflictsPreserveData: true, browserBackupAndDownload: true,
    automaticRotationRetainsInvalidAndManual: true, coldReadBack: true, hotRemovalPreservesArchives: true,
    resumedSameArchiveAfterFailure: true, importedStoppedBot: true, nativeConversationAndCredentialPreserved: true,
    restoredCustomAndEditedStarterRoles: true, restoredRolePromptUsedInNativeRequest: true,
    roleCollisionRejectedBeforeWrites: true, nativePresetCollisionRejected: true, duplicateRoleRejected: true,
    restoredDisabledRoleStayedInactive: true,
    legacyArchiveWithoutRolesImported: true, legacyArchiveWithoutSkillsImported: true,
    portableSkillFilesAndPermissions: true, invalidSkillRejectedBeforeWrites: true, conflictingSkillKept: true,
    conflictingExternalSkillKept: true, restoredSkillLoadedByNativeRole: true, disabledSkillExcludedFromNativeRegistry: true,
    mcpNamespaceConflictRejectedBeforeWrites: true, mcpArchiveRedacted: true, importedMcpStayedDisabled: true,
    restoredStdioAndHttpToolsCalledWithDestinationCredentials: true, legacyArchiveWithoutMcpImported: true }, null, 2))
}
