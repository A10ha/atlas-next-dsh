import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const skillName = 'atlas-role-fixture-skill'
const otherSkillName = 'atlas-role-hidden-skill'
const nativeSkillName = 'atlas-unmanaged-stock-skill'
const pendingSkill = 'atlas-role-pending-skill'
const skillDocument = `---\nname: ${skillName}\ndescription: Verify a synthetic role fixture.\n---\n\nATLAS_ALLOWED_SKILL_BODY\n`
const otherSkillDocument = `---\nname: ${otherSkillName}\ndescription: Verify a second synthetic role fixture.\n---\n\nATLAS_HIDDEN_SKILL_BODY\n`
const toolName = 'mcp__atlas_fixture__echo'
const nativeToolName = 'mcp__atlas_fixture__native_only'
const globalNamespace = 'atlas_global_fixture'
const roleModel = { provider: 'atlas-phase-roles', model: 'atlas-fixture-roles' }

/** 验证原版预设、Skill 与 MCP 的实际作用域及发布包生命周期。 */
export async function verifyRoles({ browser, start, stop, cli, request, call, tarball, runDirectory, redact }) {
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  await start()
  await stop()
  install()
  const patch = join(runDirectory, 'roles.overlay.yml')
  const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/roles-probe.mjs', import.meta.url))
  const mcpFixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/mcp-probe.mjs', import.meta.url))
  const globalEventsFile = join(runDirectory, 'global-mcp-events.jsonl')
  await writeFile(globalEventsFile, '')
  const probePatch = { insert: [{ id: 'atlas-roles-probe', name: fixture }, ...['atlas_fixture', globalNamespace].map(serverName => ({
    id: `mcp-${serverName}`, name: '@deepseek-ai/dsh-mcp-client',
    config: { transport: 'stdio', serverName, command: process.execPath, args: [mcpFixture, globalEventsFile, 'global-visibility'], failOnStartupError: true },
  }))] }
  const globalEvents = async event => (await readFile(globalEventsFile, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.event === event)
  await writeFile(patch, JSON.stringify([probePatch, { id: 'agent-default-model', config: roleModel }]), { flag: 'wx' })
  const nativeDirectory = join(runDirectory, 'home', 'agents', 'skills', nativeSkillName)
  await mkdir(nativeDirectory, { recursive: true })
  await writeFile(join(nativeDirectory, 'SKILL.md'), `---\nname: ${nativeSkillName}\ndescription: Verify original Skill discovery.\n---\n\nATLAS_NATIVE_SKILL_BODY\n`)
  let host = await start(patch)
  await call(host, 'workspace/create', { request: { path: join(runDirectory, 'workspace') } })
  const roles = (method, args) => call(host, `atlasRoles/${method}`, args)
  const resources = (method, args) => call(host, `atlasResources/${method}`, args)
  const probe = (method, args) => call(host, `atlasRolesProbe/${method}`, args)
  const setSkill = (name, enabled) => resources('setSkillEnabled', { request: { name, enabled } })
  const eventsFile = join(runDirectory, 'mcp-events.jsonl')
  await writeFile(eventsFile, '')
  const events = async () => (await readFile(eventsFile, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line))
  const alive = pid => {
    try { process.kill(pid, 0); return true }
    catch (error) { if (error.code === 'ESRCH') return false; throw error }
  }
  const initial = await roles('catalog')
  assert.equal(initial.defaultId, 'standard')
  assert.ok(initial.roles.some(role => role.id === 'atlas-role-standard' && role.enabled))
  const modern = cli('--version').includes('0.2.3-alpha.3')
  const entries = cli('--profile', 'web', '--dump-config').split(/(?=^- id: )/mu)
  const browserEntry = entries.find(entry => entry.startsWith('- id: atlas-browser\n'))
  const agentsEntry = entries.find(entry => entry.startsWith('- id: atlas-agents\n'))
  assert.ok(browserEntry && agentsEntry)
  const hasBrowser = !/^  disabled: true$/mu.test(browserEntry) && !/^    browserMode: false$/mu.test(agentsEntry)
  assert.deepEqual([...initial.builtInRoleIds].sort(), hasBrowser ? ['browser', 'purge'] : ['purge'])
  assert.equal((await request(host, 'atlasRoles/catalog', {}, false)).status, 401)
  const generated = await roles('generate', { request: { instruction: 'Draft a release notes reviewer',
    provider: 'atlas-phase-roles', model: 'atlas-fixture-roles', base: null } })
  assert.equal(generated.name, 'Release notes reviewer')
  assert.equal(generated.revision, 0)
  assert.ok(!(await roles('catalog')).roles.some(role => role.id === generated.id))
  assert.equal(initial.resources.skillPolicyAvailable, true)
  assert.equal(await resources('saveSkill', { request: { name: skillName, document: skillDocument, previous: null } }), skillName)
  assert.equal(await resources('saveSkill', { request: { name: otherSkillName, document: otherSkillDocument, previous: null } }), otherSkillName)
  const skill = (await resources('catalog')).skills.find(value => value.name === skillName)
  assert.ok(skill?.enabled)
  assert.equal(await resources('readSkill', { path: skill.path }), skillDocument)
  const conflict = await request(host, 'atlasResources/saveSkill', { request: { name: skillName, document: skillDocument, previous: null } })
  assert.equal(conflict.result?.error?.details?.code, 'conflict')

  const server = await resources('saveServer', { request: { ifRevision: null, server: {
    id: 'fixture-local', namespace: 'atlas_fixture', name: 'Atlas fixture MCP', revision: 0, enabled: true,
    transport: 'stdio', command: process.execPath,
    args: [mcpFixture, eventsFile], cwd: join(runDirectory, 'workspace'), url: '',
    env: {}, headers: {}, envRefs: {}, headerRefs: {},
  } } })
  assert.deepEqual(await events(), [])
  const tested = await resources('testServer', { id: server.id })
  assert.equal(tested.check?.status, 'passed', JSON.stringify(tested))
  assert.ok(tested.tools.some(tool => tool.name === toolName))
  const testedPids = (await events()).filter(row => row.event === 'start').map(row => row.pid)
  assert.equal((await events()).filter(row => row.event === 'initialize').length, 1)
  assert.ok(testedPids.every(pid => !alive(pid)))
  console.log('The temporary MCP check discovered tools and released every process.')

  const base = initial.roles.find(role => role.id === 'atlas-role-standard')
  const draft = { ...base, revision: 0, id: 'atlas-role-fixture', name: 'Atlas fixture role', description: 'Check the fixture',
    prompt: 'ATLAS_FIXTURE_ROLE_FIRST', capabilities: ['read', 'skills'], skills: { mode: 'selected', names: [skillName] },
    mcp: { mode: 'selected', names: [server.id] }, delegates: [] }
  const reserved = await request(host, 'atlasRoles/save', { request: { role: { ...draft, id: 'standard' }, ifRevision: null } })
  assert.equal(reserved.result?.error?.details?.code, 'conflict')
  const saved = await roles('save', { request: { role: draft, ifRevision: null } })
  assert.equal(saved.revision, 1)
  assert.equal((await roles('check', { role: saved })).ready, true)
  const presets = await call(host, 'agentPresets/list')
  assert.equal(presets.presets.find(role => role.isDefault)?.id, 'standard')
  assert.equal(presets.presets.find(role => role.id === saved.id)?.broken, undefined)

  const first = await probe('start', { id: saved.id })
  const old = await probe('inspect', { ...first, text: 'Inspect original role scope' })
  assert.ok(old.firstRole && old.instructions && !old.secondRole, JSON.stringify(old))
  assert.ok(old.tools.includes(toolName))
  assert.ok(old.resourceGuide && !old.globalServer && !old.globalInstructions && !old.tools.includes(nativeToolName), JSON.stringify(old))
  assert.ok(old.scopedToolDescription && !old.globalToolDescription)
  assert.ok(old.tools.includes('list_mcp_resources'))
  const beforeDeniedResources = (await globalEvents('resources/list')).length
  assert.equal(await probe('readResources', { ...first, server: globalNamespace }), null)
  assert.deepEqual(await probe('readResources', { ...first, server: 'atlas_fixture' }), { resources: [] })
  assert.equal((await globalEvents('resources/list')).length, beforeDeniedResources)
  await probe('inspect', { ...first, text: 'Invoke the managed fixture MCP tool from the selected role' })
  assert.ok((await probe('observed', first)).some(request => request.text.includes('ATLAS_SCOPED_MCP_RESULT')))
  assert.equal((await events()).filter(row => row.event === 'tools/call').length, 1)
  assert.equal((await globalEvents('tools/call')).length, 0)
  assert.ok(old.tools.includes('atlas_memory'))
  assert.ok(!old.tools.some(tool => ['write', 'edit', 'bash', 'pwsh'].includes(tool)))
  assert.ok(old.skills.includes(skillName))
  assert.ok(!old.skills.includes(otherSkillName))
  assert.ok(old.catalog.includes(skillName) && !old.catalog.includes(otherSkillName), JSON.stringify(old))
  assert.match(await probe('readSkill', { ...first, name: skillName }), /ATLAS_ALLOWED_SKILL_BODY/)
  assert.equal(await probe('readSkill', { ...first, name: otherSkillName }), null)
  const blockedInvocation = await probe('inspect', { ...first, text: `/${otherSkillName} Check the denied invocation` })
  assert.equal(blockedInvocation.hiddenSkillBody, false)
  const allowedInvocation = await probe('inspect', { ...first, text: `/${skillName} Check the allowed invocation` })
  assert.equal(allowedInvocation.allowedSkillBody, true)
  const native = await probe('start', { id: 'standard' })
  const open = await probe('inspect', { ...native, text: 'Inspect unrestricted Skill scope' })
  assert.ok(open.resourceGuide && open.globalServer && open.globalInstructions && open.tools.includes(nativeToolName), JSON.stringify(open))
  assert.ok(open.globalToolDescription && !open.scopedToolDescription)
  assert.deepEqual(await probe('readResources', { ...native, server: globalNamespace }), { resources: [{ uri: 'fixture://native', name: 'Native fixture' }] })
  await probe('inspect', { ...native, text: 'Invoke the fixture MCP tool from Standard' })
  assert.equal((await globalEvents('tools/call')).length, 1)
  assert.ok((await probe('observed', native)).some(request => request.text.includes('ATLAS_GLOBAL_MCP_RESULT')))
  assert.ok(open.skills.includes(skillName) && open.skills.includes(otherSkillName))
  assert.match(await probe('readSkill', { ...native, name: nativeSkillName }), /ATLAS_NATIVE_SKILL_BODY/)
  assert.match(await probe('readSkill', { ...native, name: otherSkillName }), /ATLAS_HIDDEN_SKILL_BODY/)
  await setSkill(otherSkillName, false)
  assert.equal((await resources('catalog')).skills.find(value => value.name === otherSkillName)?.enabled, false)
  const restricted = await probe('inspect', { ...native, text: 'Inspect native scope after Skill withdrawal' })
  assert.ok(restricted.skills.includes(skillName) && !restricted.skills.includes(otherSkillName))
  assert.ok(restricted.catalog.includes(skillName) && !restricted.catalog.includes(otherSkillName), JSON.stringify(restricted))
  assert.equal(await probe('readSkill', { ...native, name: otherSkillName }), null)
  await setSkill(otherSkillName, true)
  assert.match(await probe('readSkill', { ...native, name: otherSkillName }), /ATLAS_HIDDEN_SKILL_BODY/)
  await setSkill(otherSkillName, false)
  const pendingRead = probe('readSkill', { ...native, name: pendingSkill })
  try {
    assert.equal(await Promise.race([probe('waitForSkillLoad'), pendingRead]), true)
    await setSkill(pendingSkill, false)
  } finally { await probe('releaseSkill') }
  assert.equal(await pendingRead, null)
  await setSkill(pendingSkill, true)
  assert.match(await probe('readSkill', { ...native, name: pendingSkill }), /ATLAS_PENDING_SKILL_BODY/)
  await probe('close', native)

  const updated = await roles('save', { request: { role: { ...saved, prompt: 'ATLAS_FIXTURE_ROLE_SECOND', skills: { mode: 'none', names: [] },
    mcp: { mode: 'none', names: [] } }, ifRevision: saved.revision } })
  const second = await probe('start', { id: updated.id })
  const fresh = await probe('inspect', { ...second, text: 'Inspect replacement role scope' })
  assert.ok(fresh.secondRole && !fresh.firstRole && !fresh.instructions)
  assert.ok(!fresh.tools.includes(toolName))
  assert.ok(!fresh.resourceGuide && !fresh.globalServer && !fresh.globalInstructions && !fresh.tools.includes(nativeToolName), JSON.stringify(fresh))
  assert.ok(!fresh.tools.some(name => ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'].includes(name)))
  await probe('inspect', { ...second, text: 'Invoke the fixture MCP tool from the restricted role' })
  assert.equal((await globalEvents('tools/call')).length, 1)
  assert.ok(!(await probe('observed', second)).some(request => request.text.includes('ATLAS_GLOBAL_MCP_RESULT')))
  assert.ok(!fresh.tools.includes('skill'))
  const retained = await probe('inspect', { ...first, text: 'Inspect original role after replacement' })
  assert.ok(retained.firstRole && retained.tools.includes(toolName))
  const ptcRole = await roles('save', { request: { role: { ...draft, id: 'atlas-role-fixture-ptc', name: 'Atlas fixture PTC role', template: 'ptc', advanced: true,
    mcp: { mode: 'all', names: [] } }, ifRevision: null } })
  const ptc = await probe('start', { id: ptcRole.id })
  const programmatic = await probe('inspect', { ...ptc, text: 'Inspect all managed MCP services in PTC' })
  assert.ok(programmatic.tools.includes('run_code') && programmatic.instructions && programmatic.resourceGuide, JSON.stringify(programmatic))
  assert.ok(programmatic.scopedToolDescription && !programmatic.globalToolDescription && !programmatic.globalInstructions && !programmatic.globalServer,
    JSON.stringify(programmatic))
  await probe('close', ptc)
  const enabledAgain = await resources('saveServer', { request: { server: { ...server, enabled: false }, ifRevision: server.revision } })
  assert.equal(enabledAgain.enabled, false)
  const disabled = await probe('inspect', { ...first, text: 'Inspect role after MCP disablement' })
  assert.ok(!disabled.tools.includes(toolName) && !disabled.instructions, JSON.stringify(disabled))
  if (modern) assert.equal(disabled.withdrawal, true)
  assert.ok(!disabled.resourceGuide && !disabled.globalInstructions && !disabled.tools.includes(nativeToolName), JSON.stringify(disabled))
  assert.equal(await probe('readResources', { ...first, server: 'atlas_fixture' }), null)
  await probe('inspect', { ...first, text: 'Invoke the fixture MCP tool after the managed server was disabled' })
  assert.equal((await globalEvents('tools/call')).length, 1)
  const allPids = (await events()).filter(row => row.event === 'start').map(row => row.pid)
  assert.equal((await events()).filter(row => row.event === 'initialize').length, 3)
  assert.ok(allPids.every(pid => !alive(pid)))
  console.log('Managed and global MCP calls, PTC visibility, and disablement passed.')
  await probe('close', first)
  await probe('close', second)

  const page = await browser.newPage({ locale: 'en-US' })
  const errors = []
  page.on('pageerror', error => errors.push(redact(error.message)))
  const preview = page.getByRole('dialog', { name: 'Preview Notice', exact: true })
  const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
  await page.addLocatorHandler(preview, dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
  await page.addLocatorHandler(onboarding, dialog =>
    dialog.getByRole('button', { name: 'Close', exact: true }).evaluateAll(buttons => { buttons[0]?.click() }))
  const panel = page.getByRole('button', { name: 'Agents and tools', exact: true })
  let savedFromBrowser
  try {
    await page.goto(host.launchUrl)
    const navigation = page.getByRole('navigation', { name: 'Global panels', exact: true })
    await navigation.waitFor()
    if (!(await panel.count())) await navigation.getByRole('button', { name: 'More', exact: true }).click()
    await panel.click({ timeout: 25000 })
    await page.getByText('Atlas fixture role', { exact: true }).waitFor({ timeout: 15000 })
    const rolePage = page.locator('[data-atlas-agents]')
    const generatedTitle = 'Release notes reviewer'
    const generatedPrompt = 'Summarize changes in the supplied notes.'
    await rolePage.getByRole('button', { name: 'Create with AI', exact: true }).click()
    await rolePage.getByRole('textbox', { name: 'Describe your role', exact: true }).fill('Create a reviewer for this release.')
    await rolePage.getByRole('combobox', { name: 'Generation model', exact: true }).click()
    await page.getByRole('option', { name: /atlas-fixture-roles$/u }).click()
    await rolePage.getByRole('button', { name: 'Generate draft', exact: true }).click()
    await rolePage.getByRole('heading', { name: 'Review the generated draft', exact: true }).waitFor()
    await rolePage.getByText(generatedPrompt, { exact: true }).waitFor()
    assert.ok(!(await roles('catalog')).roles.some(role => role.name === generatedTitle))
    await rolePage.getByRole('button', { name: 'Use this draft', exact: true }).click()
    const name = rolePage.getByRole('textbox', { name: 'Name', exact: true })
    assert.equal(await name.inputValue(), generatedTitle)
    assert.equal(await rolePage.getByRole('textbox', { name: 'Role instructions', exact: true }).inputValue(), generatedPrompt)
    const browserRole = 'Atlas browser trial reviewer'
    await name.fill(browserRole)
    await rolePage.getByRole('button', { name: 'Save and try', exact: true }).click()
    const returnToRole = page.getByRole('button', { name: 'Return to role editor', exact: true })
    await returnToRole.click()
    assert.equal(await name.inputValue(), browserRole)
    await rolePage.getByRole('button', { name: 'Back', exact: true }).click()
    await rolePage.locator('article').filter({ hasText: browserRole }).getByRole('button', { name: 'Try role', exact: true }).click()
    const composer = page.locator('[data-composer-input]').first()
    const trial = 'Review the controlled release notes.'
    await composer.click()
    await page.keyboard.type(trial)
    await composer.press('Enter')
    const sessionId = await composer.evaluate(element => element.closest('[data-conversation-session]')?.getAttribute('data-conversation-session'))
    assert.ok(sessionId)
    const transcript = page.locator(`[data-conversation-session="${sessionId}"] [data-conversation-scroll]`)
    await transcript.getByText('Acknowledged the controlled role fixture.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Send message', exact: true }).waitFor()
    const trialRequest = (await probe('observed', { sessionId })).find(request => request.text.includes(trial))
    assert.ok(trialRequest?.text.includes(generatedPrompt))
    assert.ok(!trialRequest.tools.some(tool => ['write', 'edit', 'bash', 'pwsh', 'subagent'].includes(tool)))
    await returnToRole.click()
    assert.equal(await name.inputValue(), browserRole)
    savedFromBrowser = (await roles('catalog')).roles.find(role => role.name === browserRole)
    assert.equal(savedFromBrowser?.revision, 1)
    assert.equal(savedFromBrowser.prompt, generatedPrompt)
    await page.getByRole('button', { name: 'Skills', exact: true }).click()
    await page.getByText(skillName, { exact: true }).waitFor({ timeout: 15000 })
    await page.getByRole('button', { name: 'MCP services', exact: true }).click()
    await page.getByText(server.name, { exact: true }).waitFor({ timeout: 15000 })
    await page.getByRole('button', { name: 'Tools and plugins', exact: true }).click()
    await page.getByRole('heading', { name: 'Installed plugins', exact: true }).waitFor({ timeout: 45000 })
    await page.getByRole('button', { name: 'View Atlas', exact: true }).waitFor({ timeout: 45000 })
  } catch (error) {
    throw new Error(redact(`${JSON.stringify(errors)}\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
  } finally { await page.close() }
  assert.deepEqual(errors, [])
  console.log('Chromium generated an unsaved draft, saved it explicitly, and returned from a native role trial before and after sending.')
  await stop()
  host = await start(patch)
  const restored = await roles('catalog')
  assert.equal(restored.roles.find(role => role.id === saved.id)?.revision, 2)
  assert.deepEqual(restored.roles.find(role => role.id === savedFromBrowser.id), savedFromBrowser)
  assert.equal(await resources('readSkill', { path: skill.path }), skillDocument)
  assert.equal(restored.resources.servers.find(value => value.id === server.id)?.enabled, false)
  assert.equal(restored.resources.skills.find(value => value.name === otherSkillName)?.enabled, false)
  const restartedNative = await probe('start', { id: 'standard' })
  assert.equal(await probe('readSkill', { ...restartedNative, name: otherSkillName }), null)
  await probe('close', restartedNative)
  assert.equal((await events()).filter(row => row.event === 'start').length, allPids.length)
  const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
  assert.equal(removal.application, 'applied')
  assert.equal((await request(host, 'atlasRoles/catalog')).result?.error?.code, 'gateway/definition-unavailable')
  const after = await call(host, 'agentPresets/list')
  assert.equal(after.presets.find(role => role.isDefault)?.id, 'standard')
  assert.ok(!after.presets.some(role => role.id === saved.id))
  const uninstalledNative = await probe('start', { id: 'standard' })
  assert.match(await probe('readSkill', { ...uninstalledNative, name: nativeSkillName }), /ATLAS_NATIVE_SKILL_BODY/)
  const restoredNative = await probe('inspect', { ...uninstalledNative, text: 'Inspect native MCP after removal' })
  assert.ok(restoredNative.globalInstructions && restoredNative.globalServer && restoredNative.tools.includes(nativeToolName))
  await probe('close', uninstalledNative)
  await stop()
  install()
  host = await start(patch)
  const reinstalled = await roles('catalog')
  assert.ok(reinstalled.roles.some(role => role.id === saved.id && role.revision === updated.revision))
  assert.deepEqual(reinstalled.roles.find(role => role.id === savedFromBrowser.id), savedFromBrowser)
  assert.equal(await resources('readSkill', { path: skill.path }), skillDocument)
  await stop()
  const nativePatch = join(runDirectory, 'native-skill.overlay.yml')
  await writeFile(nativePatch, JSON.stringify([{ id: 'skill', disabled: false }, { id: 'tools', disabled: false }, probePatch]), { flag: 'wx' })
  host = await start(nativePatch)
  assert.equal((await resources('catalog')).skillPolicyAvailable, false)
  assert.deepEqual((await roles('catalog')).builtInRoleIds, [])
  const unavailable = await request(host, 'atlasRoles/save', { request: { role: { ...draft, id: 'atlas-role-unavailable-policy' }, ifRevision: null } })
  assert.equal(unavailable.result?.error?.details?.code, 'skill-role-policy-unavailable')
  const unavailableMcp = await roles('check', { role: { ...updated, skills: { mode: 'none', names: [] } } })
  assert.deepEqual(unavailableMcp, { ready: false, issues: [{ code: 'mcp-role-policy-unavailable', resource: updated.id }] })
  const overriddenNative = await probe('start', { id: 'standard' })
  assert.match(await probe('readSkill', { ...overriddenNative, name: nativeSkillName }), /ATLAS_NATIVE_SKILL_BODY/)
  await probe('close', overriddenNative)
  console.log(JSON.stringify({ stockDefaultsPreserved: true, stockRoleIdsReserved: true, realMcpHandshake: true,
    releasedProbeAndAgentMcp: true, managedSkillPersistence: true, roleSkillIsolation: true,
    modelSkillCatalogFiltered: true, directSkillInvocationFiltered: true, globalSkillWithdrawalAndRestore: true,
    pendingSkillWithdrawn: true, originalSkillOverride: true, originalSkillAvailableAfterRemoval: true,
    roleMcpDeclarationsFiltered: true, roleMcpInstructionsFiltered: true, roleMcpResourceNamesFiltered: true,
    selectedRoleMcpExecuted: true, roleMcpExecutionDenied: true, sameNamespaceGlobalFallbackDenied: true, nativeMcpPreserved: true, ptcMcpCatalogFiltered: true,
    roleGenerations: true, disabledServerStayedOffAfterRestart: true,
    browserRoleSkillMcpPages: true, browserAIDraftAndNativeRoleTrial: true, nativePluginManagerLink: true,
    hotRemoval: removal.application, reinstallReadBack: true }, null, 2))
}
