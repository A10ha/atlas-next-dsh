import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const title = 'Atlas scheduled review fixture'
const instruction = 'Review the controlled scheduled fixture.'
const roleName = 'Atlas scheduled reviewer fixture'
const roleId = 'atlas-role-scheduled-review'
const marker = 'ATLAS_SCHEDULED_REVIEW_ROLE'

/** 验证同一原生任务通过界面保存角色，并按该角色启动模型请求。 */
export async function verifySchedule({ browser, start, stop, cli, call, request, tarball, runDirectory, redact, acknowledgePreview }) {
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  let host = await start()
  await acknowledgePreview(host)
  const originalRoleEndpoint = await request(host, 'atlasRoles/catalog')
  assert.notEqual(originalRoleEndpoint.result?.ok, true)
  const list = async () => (await call(host, 'schedule/list', { request: {} })).items
  const legacy = await call(host, 'schedule/create', { request: { title: 'Existing native automation', prompt: 'Legacy fixture',
    timing: { kind: 'after', after_seconds: 3600 }, target: { kind: 'new_once', create: { agentPreset: 'standard' } } } })
  await stop()
  install()
  const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/roles-probe.mjs', import.meta.url))
  const patch = join(runDirectory, 'schedule.overlay.yml')
  await writeFile(patch, JSON.stringify([
    { id: 'agent-default-model', config: { provider: 'atlas-phase-roles', model: 'atlas-fixture-roles' } },
    { insert: [{ id: 'atlas-roles-probe', name: fixture }] },
  ]), { flag: 'wx' })
  host = await start(patch)
  const catalog = await call(host, 'atlasRoles/catalog')
  const base = catalog.roles.find(role => role.id === 'atlas-role-standard')
  assert.ok(base)
  const saved = await call(host, 'atlasRoles/save', { request: { ifRevision: null, role: {
    ...base, id: roleId, revision: 0, name: roleName, prompt: marker,
  } } })
  assert.equal(saved.id, roleId)
  const roleCatalog = await call(host, 'atlasRoles/catalog')
  const native = roleCatalog.automationPresets.find(role => role.id === 'standard')
  assert.ok(native)
  assert.ok(roleCatalog.automationPresets.some(role => role.id === roleId && role.name === roleName))
  const page = await browser.newPage({ locale: 'en-US' })
  const errors = []
  page.on('pageerror', error => errors.push(redact(error.message)))
  const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
  await page.addLocatorHandler(onboarding, dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
  const openTasks = async () => {
    await page.goto(host.launchUrl)
    const navigation = page.getByRole('navigation', { name: 'Global panels', exact: true })
    await navigation.waitFor()
    const button = page.getByRole('button', { name: 'Automation tasks', exact: true })
    if (!(await button.count())) await navigation.getByRole('button', { name: 'More', exact: true }).click()
    await button.click()
    await page.getByRole('heading', { name: 'Automation tasks', exact: true }).waitFor()
  }
  const openCreate = async (surface = 'dialog') => {
    await page.getByRole('button', { name: 'Choose a creation method', exact: true }).click()
    await page.getByText('Create manually', { exact: true }).click()
    const dialog = page.getByRole(surface, { name: 'Create manually', exact: true })
    await dialog.waitFor()
    return dialog
  }
  try {
    await openTasks()
    const dialog = await openCreate()
    await dialog.getByRole('textbox', { name: 'Automation task name', exact: true }).fill(title)
    await dialog.getByRole('textbox', { name: 'Automation task instruction', exact: true }).fill(instruction)
    await dialog.getByRole('button', { name: /^Agent role Default role$/u }).click()
    await page.getByRole('menuitem', { name: native.name, exact: true }).waitFor()
    await page.getByRole('menuitem', { name: roleName, exact: true }).click()
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const created = (await list()).find(task => task.title === title)
    assert.ok(created)
    assert.equal(created.target.create.agentPreset, roleId)
    assert.equal((await list()).find(task => task.id === legacy.id)?.target.create.agentPreset, 'standard')
    console.log('Chromium saved the selected Atlas role in the native task.')

    await stop()
    host = await start(patch)
    const restored = (await list()).find(task => task.id === created.id)
    assert.equal(restored?.target.create.agentPreset, roleId)
    await openTasks()
    await page.getByText(title, { exact: true }).first().click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: new RegExp(`^Agent role ${roleName}$`, 'u') }).waitFor()
    const setRole = async name => {
      await page.getByRole('button', { name: /^Agent role /u }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
      await page.getByRole('button', { name: 'Save changes', exact: true }).click()
      await page.getByRole('button', { name: 'Edit', exact: true }).waitFor()
    }
    await setRole(native.name)
    assert.equal((await list()).find(task => task.id === created.id)?.target.create.agentPreset, 'standard')
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await setRole(roleName)
    assert.equal((await list()).find(task => task.id === created.id)?.target.create.agentPreset, roleId)
    await page.getByRole('button', { name: 'Automation task actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Run now', exact: true }).click()
    const end = Date.now() + 20000
    let delivered = false
    while (Date.now() < end) {
      const task = (await list()).find(task => task.id === created.id)
      if (task?.lastDelivery) {
        const sessionId = task.lastDelivery.targetSessionId
        const requests = await call(host, 'atlasRolesProbe/observed', { sessionId })
        if (requests.some(row => row.text.includes(instruction) && row.text.includes(marker))) {
          assert.equal(task.target.sessionId, sessionId)
          delivered = true
          break
        }
      }
      await delay(100)
    }
    assert.ok(delivered, 'The scheduled Session did not use the Atlas role in its model request')
    console.log('Run now delivered the task to a Session that used the Atlas role.')

    await stop()
    const fallback = join(runDirectory, 'schedule-native.overlay.yml')
    await writeFile(fallback, JSON.stringify([{ id: 'ui-schedule', disabled: false }]), { flag: 'wx' })
    host = await start(fallback)
    await openTasks()
    const nativeDialog = await openCreate('complementary')
    assert.equal(await nativeDialog.getByRole('button', { name: /^Agent role/u }).count(), 0)
    await nativeDialog.getByRole('button', { name: 'Discard', exact: true }).click()
    await stop()
    host = await start(patch)
    const removed = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removed.application, 'applied')
    assert.equal((await request(host, 'atlasRoles/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    await openTasks()
    const uninstalledEditor = await openCreate('complementary')
    assert.equal(await uninstalledEditor.getByRole('button', { name: /^Agent role/u }).count(), 0)
    await stop()
    host = await start()
    assert.deepEqual(await request(host, 'atlasRoles/catalog'), originalRoleEndpoint)
    assert.ok((await list()).some(task => task.id === created.id && task.lastDelivery !== undefined))
    assert.ok((await list()).some(task => task.id === legacy.id && task.target.create.agentPreset === 'standard'))
    await openTasks()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await page.getByText(title, { exact: true }).first().waitFor()
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ nativeTaskRetained: true, browserRoleSelection: true, roleRetainedAfterRestart: true, roleOnlyEdit: true,
      nativeDeliveryUsedRole: true, overrideKeptNativePage: true, hotRemoval: removed.application, tasksRetained: true }, null, 2))
  } catch (error) {
    throw new Error(redact(`${JSON.stringify(errors)}\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
  } finally { await page.close() }
}
