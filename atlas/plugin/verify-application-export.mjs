import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const roleId = 'atlas-role-migration-fixture'
const skillName = 'atlas-migration-fixture'
const mcpId = 'migration-fixture-mcp'
const credentialVariable = 'ATLAS_MCP_BACKUP_TOKEN'
const sourceCredential = 'atlas-backup-local-source'
const destinationCredential = 'atlas-backup-local-target'
const png = {
  mediaType: 'image/png', name: 'migration.png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC',
}
const scope = { kind: 'personal' }

/** 从真实 Atlas 应用导出迁移归档，并在独立原版 DSH 环境导入和冷读。 */
export async function verifyApplicationExport({ startSource, stopSource, start, stop, cli, request, call, workspace, runDirectory, tarball }) {
  const fixtures = new URL('../evidence/dsh-plugin-phase1-2026-12-04/', import.meta.url)
  const mcpFixture = fileURLToPath(new URL('mcp-probe.mjs', fixtures))
  const eventsFile = join(runDirectory, 'application-export-mcp-events.jsonl')
  await writeFile(eventsFile, '', { flag: 'wx' })
  const readMcpEvents = async () => (await readFile(eventsFile, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line))
  const patch = join(runDirectory, 'application-export-role.overlay.yml')
  await writeFile(patch, JSON.stringify([{ insert: [{ id: 'atlas-migration-role-probe', name: fileURLToPath(new URL('roles-probe.mjs', fixtures)) }] }]), { flag: 'wx' })
  const saveCredential = (host, value) => call(host, 'atlasResources/saveSecret', { request: {
    id: mcpId, target: 'env', key: credentialVariable, value,
  } })
  const saveServer = (host, server, ifRevision) => call(host, 'atlasResources/saveServer', { request: { ifRevision, server } })
  const source = await startSource()
  const { sessionId } = await call(source, 'session/create', { request: { cwd: workspace } })
  await call(source, 'session/rename', { request: { sessionId, title: 'Session stays in Atlas' } })
  const callMemory = async (host, method, args) => {
    const result = await call(host, `atlasMemory/${method}`, { request: args })
    assert.equal(result.ok, true, JSON.stringify(result))
    return result.value
  }
  const title = 'Migration fixture memory'
  const sourceSession = await call(source, 'session/create', { request: { cwd: workspace } })
  const evidence = { text: 'Synthetic source evidence', label: 'Fixture evidence', sessionId: sourceSession.sessionId }
  const entity = await callMemory(source, 'entity', { scope, type: 'project', name: 'Migration fixture project', aliases: [] })
  const fact = await callMemory(source, 'create', { kind: 'fact', scope, title, text: 'Migration fixture fact',
    source: evidence, entities: [entity.id], candidate: false })
  const note = { title: 'Migration fixture note', text: 'Material from Atlas', color: 'neutral', pinned: false, assets: [] }
  const saved = await call(source, 'atlasWorkbench/saveNote', { request: { ...note, ifVersion: null } })
  const uploaded = await call(source, 'atlasWorkbench/uploadImage', { id: saved.id, input: png })
  const edited = await call(source, 'atlasWorkbench/saveNote', { request: { ...note, id: saved.id, ifVersion: saved.version,
    text: note.text + `\n\n![Fixture](atlas-image:${uploaded.attachmentId})` } })
  const skill = `---\nname: ${skillName}\ndescription: Migration fixture\n---\n\nRead the synthetic evidence.\n`
  await call(source, 'atlasResources/saveSkill', { request: { name: skillName, document: skill, previous: null } })
  const sourceRef = await saveCredential(source, sourceCredential)
  const server = await saveServer(source, {
    id: mcpId, namespace: 'atlas_fixture', name: 'Migration fixture MCP', revision: 0, enabled: true,
    transport: 'stdio', command: process.execPath, args: [mcpFixture, eventsFile, 'portable-migration'], cwd: workspace, url: '',
    env: {}, envRefs: { [credentialVariable]: sourceRef }, headers: {}, headerRefs: {},
  }, null)
  const checked = await call(source, 'atlasResources/testServer', { id: server.id })
  assert.equal(checked.check?.status, 'passed', JSON.stringify(checked.check))
  assert.ok((await readMcpEvents()).some(row => row.event === 'start' && row.credential === 'source'))
  const starter = (await call(source, 'atlasRoles/catalog')).roles.find(row => row.id === 'standard')
  assert.ok(starter)
  const editedStarter = await call(source, 'atlasRoles/save', { request: {
    role: { ...starter, prompt: 'Migrated starter prompt' }, ifRevision: starter.revision,
  } })
  const role = await call(source, 'atlasRoles/save', { request: { ifRevision: null, role: {
    id: roleId, revision: 0, name: 'Migration fixture role', description: 'Stored fixture role', prompt: 'Read the synthetic evidence.',
    template: 'standard', capabilities: ['read', 'skills', 'delegate'], skills: { mode: 'selected', names: [skillName] },
    mcp: { mode: 'selected', names: [server.id] }, delegates: ['standard'], enabled: true, advanced: false,
  } } })
  const bot = await call(source, 'atlasChannels/putNode', { request: { ifRevision: null, node: {
    id: 'migration-fixture-bot', revision: 0, enabled: true, autostart: false, desired: 'stopped', transport: 'abp',
    platform: 'qq_official_webhook', name: 'Migration fixture Bot', cwd: workspace,
    agentPreset: 'standard', permissionPreset: 'workspace-write', provider: 'migration-fixture', model: 'synthetic',
    persona: '', toolAllow: null, apiOrigin: 'http://127.0.0.1:1', tokenOrigin: 'http://127.0.0.1:1',
    appId: 'migration-fixture', publicKey: '', receiveId: '', maxInflight: 1,
  } } })
  assert.equal(bot.ok, true)
  assert.equal((await request(source, 'atlasRecovery/exportPluginData', {}, false)).status, 401)
  const before = await call(source, 'atlasRecovery/status')
  assert.equal(before.portableExportAvailable, true)
  const document = await call(source, 'atlasRecovery/exportPluginData')
  const archive = JSON.parse(document)
  assert.equal(archive.format, 'atlas-next-plugin-snapshot')
  assert.equal(archive.version, 1)
  assert.notEqual(archive.appVersion, '')
  assert.deepEqual(archive.settings, [])
  assert.deepEqual(archive.secretsOmitted, [])
  const byPath = new Map(archive.files.map(file => [file.path, file]))
  for (const file of archive.files) {
    assert.match(file.path, /^(?:storages|attachments|managed-skills)\//u)
    const contents = Buffer.from(file.data, 'base64')
    assert.equal(createHash('sha256').update(contents).digest('hex'), file.digest)
    assert.ok(!contents.includes(sourceCredential), `${file.path} contains the source credential`)
  }
  const exportedMcp = JSON.parse(Buffer.from(byPath.get('storages/mcp.json').data, 'base64').toString('utf8'))
  assert.deepEqual(exportedMcp, { version: 1, servers: [{ ...server, enabled: false }] })
  assert.equal(byPath.get(`attachments/${uploaded.attachmentId.slice('sha256:'.length)}`)?.data, png.data)
  assert.equal(Buffer.from(byPath.get(`managed-skills/${skillName}/SKILL.md`).data, 'base64').toString(), skill)
  const after = await call(source, 'atlasRecovery/status')
  assert.deepEqual(after.records, before.records)
  assert.equal(after.lastBackupAt, before.lastBackupAt)
  const sourceRoles = await call(source, 'atlasRoles/catalog')
  assert.deepEqual(sourceRoles.roles.find(row => row.id === 'standard'), editedStarter)
  assert.deepEqual(sourceRoles.roles.find(row => row.id === role.id), role)
  assert.equal((await call(source, 'atlasChannels/catalog')).nodes.find(row => row.id === 'migration-fixture-bot').agentPreset, 'standard')
  const full = await call(source, 'atlasRecovery/createBackup')
  const fullDocument = await call(source, 'atlasRecovery/download', { id: full.id })
  assert.equal(JSON.parse(fullDocument).format, 'atlas-next-snapshot')
  await stopSource()
  const sourceMcpEvents = await readMcpEvents()
  console.log('The Atlas application exported the managed MCP reference, Skill and role without the source credential.')

  let target = await start()
  const native = await call(target, 'session/create', { request: { cwd: workspace } })
  await call(target, 'session/rename', { request: { sessionId: native.sessionId, title: 'Native destination session' } })
  await stop()
  cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  target = await start()
  const unsupported = await request(target, 'atlasRecovery/preview', { request: { document: fullDocument } })
  assert.equal(unsupported.result.error.details.code, 'invalid-backup')
  const preview = await call(target, 'atlasRecovery/preview', { request: { document } })
  assert.equal(preview.sessions, 0)
  assert.equal(preview.appVersion, archive.appVersion)
  assert.equal(preview.digest, createHash('sha256').update(document).digest('hex'))
  const restored = await call(target, 'atlasRecovery/restore', { request: { document, expectedDigest: preview.digest } })
  assert.equal(restored.restartRequired, false)
  assert.ok(restored.safetyBackup)
  await stop()
  target = await start(patch)
  const graph = await callMemory(target, 'graph', { scope, includeCandidates: false, entityId: entity.id })
  assert.ok(graph.entities.some(row => row.id === entity.id))
  const restoredFact = graph.entries.find(row => row.id === fact.id)
  assert.equal(restoredFact.version, fact.version)
  assert.deepEqual(restoredFact.source, fact.source)
  assert.deepEqual(restoredFact.entities, [entity.id])
  const restoredNote = (await call(target, 'atlasWorkbench/catalog')).notes.find(row => row.id === edited.id)
  assert.deepEqual(restoredNote, edited)
  assert.equal(await call(target, 'atlasWorkbench/imagePreview', { id: edited.id, attachmentId: uploaded.attachmentId }), `data:image/png;base64,${png.data}`)
  const restoredRoles = await call(target, 'atlasRoles/catalog')
  const stockStarterId = 'atlas-role-standard'
  assert.equal(restoredRoles.defaultId, 'standard')
  assert.deepEqual(restoredRoles.roles.find(row => row.id === stockStarterId), { ...editedStarter, id: stockStarterId })
  assert.deepEqual(restoredRoles.roles.find(row => row.id === role.id), { ...role, delegates: [stockStarterId] })
  const importedServer = (await call(target, 'atlasResources/catalog')).servers.find(row => row.id === server.id)
  assert.deepEqual(importedServer, exportedMcp.servers[0])
  assert.deepEqual(await readMcpEvents(), sourceMcpEvents)
  const beforeCredential = await call(target, 'atlasResources/testServer', { id: server.id })
  assert.equal(beforeCredential.check?.failure, 'credentials')
  assert.deepEqual(await readMcpEvents(), sourceMcpEvents)
  const targetRef = await saveCredential(target, destinationCredential)
  assert.notEqual(targetRef, sourceRef)
  await saveServer(target, { ...importedServer, enabled: true, envRefs: { [credentialVariable]: targetRef } }, importedServer.revision)
  const trial = await call(target, 'atlasRolesProbe/start', { id: role.id })
  try {
    assert.match(await call(target, 'atlasRolesProbe/readSkill', { ...trial, name: skillName }), /Read the synthetic evidence\./u)
    const observed = await call(target, 'atlasRolesProbe/inspect', { ...trial, text: 'Invoke the managed fixture MCP tool from the migrated role' })
    assert.ok(observed.tools.includes('mcp__atlas_fixture__echo'))
    const requests = await call(target, 'atlasRolesProbe/observed', trial)
    assert.ok(requests.some(row => row.text.includes(role.prompt) && row.text.includes('ATLAS_SCOPED_MCP_RESULT')))
  } finally { assert.equal(await call(target, 'atlasRolesProbe/close', trial), true) }
  const targetMcpEvents = (await readMcpEvents()).slice(sourceMcpEvents.length)
  const invocations = targetMcpEvents.filter(row => row.event === 'tools/call')
  assert.equal(invocations.length, 1)
  assert.ok(targetMcpEvents.some(row => row.event === 'start' && row.pid === invocations[0].pid && row.credential === 'destination'))
  const restoredBot = (await call(target, 'atlasChannels/catalog')).nodes.find(row => row.id === 'migration-fixture-bot')
  assert.equal(restoredBot.agentPreset, stockStarterId)
  assert.equal(restoredBot.desired, 'stopped')
  const nativeEvents = await call(target, 'session/events', { request: { address: { kind: 'session', sessionId: native.sessionId }, maxMessages: 10 } })
  assert.match(JSON.stringify(nativeEvents), /Native destination session/u)
  const missingSource = await request(target, 'session/events', { request: { address: { kind: 'session', sessionId: sourceSession.sessionId }, maxMessages: 10 } })
  assert.equal(missingSource.result?.ok, false)
  console.log(JSON.stringify({ applicationExport: true, anonymousRejected: true, nativeBackupStillWorks: true,
    fullBackupRejectedByPlugin: true, archiveVersion: archive.version, appVersion: archive.appVersion, files: archive.files.length,
    sourceAndEntityPreserved: true, noteImagePreserved: true, managedSkillAndRolePreserved: true,
    migratedRoleLoadedSkill: true, migratedRoleCalledMcpWithDestinationCredential: true,
    migratedStarterRoleAndReferences: true, nativeDestinationSessionPreserved: true }))
}
