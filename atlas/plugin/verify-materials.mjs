import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const bundle = '@atlas-next/dsh-atlas'
const catalogEndpoint = 'atlasWorkbench/catalog'
const browserText = 'Atlas package verification quick note'
const savedTitle = 'Atlas package verification material'
const factText = 'Atlas package verification manual fact.'
const editedFactText = 'Atlas package verification revised fact.'
const excerptText = 'The studio opens at nine.'
const png = {
  mediaType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC',
  name: 'fixture.png',
}

/** 在原版 profile 验证随手记、素材和记忆库的持久操作及卸载。 */
export async function verifyMaterials({ browser, start, stop, cli, request, call, tarball, redact }) {
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  await start()
  await stop()
  install()
  const profile = cli('--profile', 'web', '--dump-config')
  assert.ok(profile.includes(bundle))

  let host = await start()
  const rows = await call(host, 'pluginManager/listBundles')
  const installed = rows.find(row => row.name === bundle)
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
  assert.equal(installed?.version, manifest.version)
  assert.deepEqual(installed.title ?? installed.meta?.title, { en: 'Atlas', zh: 'Atlas' })
  assert.equal((await request(host, catalogEndpoint, {}, false)).status, 401)
  assert.deepEqual((await call(host, catalogEndpoint)).notes, [])
  const write = { title: savedTitle, text: 'Owned by the test profile', color: 'neutral', pinned: false, assets: [] }
  const saved = await call(host, 'atlasWorkbench/saveNote', { request: { ...write, ifVersion: null } })
  assert.equal(saved.title, savedTitle)
  assert.equal(saved.version, 1)
  const image = await call(host, 'atlasWorkbench/uploadImage', { id: saved.id, input: png })
  const imagePreview = { id: saved.id, attachmentId: image.attachmentId }
  const editedText = `${excerptText} The library closes at eight.\n\n![Fixture](atlas-image:${image.attachmentId})`
  const edited = await call(host, 'atlasWorkbench/saveNote', {
    request: { ...write, id: saved.id, ifVersion: saved.version, text: editedText },
  })
  assert.equal(edited.version, 2)
  assert.deepEqual(edited.images?.map(item => item.attachmentId), [image.attachmentId])
  const stale = await request(host, 'atlasWorkbench/saveNote', {
    request: { ...write, id: saved.id, ifVersion: saved.version },
  })
  assert.equal(stale.result?.ok, false)
  assert.equal((await call(host, catalogEndpoint)).notes[0]?.text, edited.text)

  const { namespaces } = await call(host, 'settings/describe')
  const quickNote = namespaces.find(row => row.ns === 'atlas-workbench')
  const workspaceConfig = manifest.engines.dsh === '0.2.3-alpha.3'
  assert.deepEqual(quickNote?.value, { captureEnabled: true, captureSaveDelayMs: 600, ...(workspaceConfig ? { recentViewLimit: 10 } : {}) })
  if (workspaceConfig) {
    const settings = await call(host, 'settings/update', { ns: 'atlas-workbench', patch: { recentViewLimit: 5 } })
    assert.equal(settings.value.recentViewLimit, 5)
  }

  const page = await browser.newPage({ locale: 'en-US' })
  const errors = []
  const failedResponses = []
  page.on('response', response => {
    if (response.status() < 400) return
    const { pathname, search } = new URL(response.url())
    const resource = pathname === '/plugins/' && search.startsWith('??') ? pathname + search : pathname
    failedResponses.push([response.status(), resource])
  })
  page.on('pageerror', error => errors.push(redact(error.message)))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(redact(message.text()))
  })
  const button = page.getByRole('button', { name: 'Quick note', exact: true })
  const library = page.getByRole('button', { name: 'Memory library', exact: true })
  const collection = page.getByRole('region', { name: 'Memory and materials', exact: true })
  const list = collection.getByRole('list', { name: 'Memory and materials', exact: true })
  page.setDefaultTimeout(15000)
  const preview = page.getByRole('dialog', { name: 'Preview Notice', exact: true })
  const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
  await page.addLocatorHandler(preview, dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
  await page.addLocatorHandler(onboarding, dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
  const css = page.locator(`style[data-plugin='${bundle}']`)
  try {
    await page.goto(host.launchUrl)
    await button.click({ timeout: 30000 })
    const note = page.getByRole('region', { name: 'Quick note', exact: true })
    const body = note.getByRole('textbox', { name: 'Content', exact: true })
    await body.fill(browserText, { timeout: 10000 })
    await note.getByText('Saved as material', { exact: true }).waitFor()
    const selected = await body.evaluate(element => {
      element.focus()
      const range = element.ownerDocument.createRange()
      range.selectNodeContents(element)
      const selection = element.ownerDocument.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return selection.toString().trim()
    })
    assert.equal(selected, browserText)
    await note.getByRole('button', { name: 'Bold', exact: true }).click()
    await body.locator('strong').waitFor({ timeout: 10000 })
    await note.getByText('Saved as material', { exact: true }).waitFor({ timeout: 15000 })
    await note.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Standard mode', exact: true }).click()
    await page.getByText('Atlas Standard', { exact: true }).waitFor({ timeout: 10000 })
    await page.keyboard.press('Escape')
    await library.click({ timeout: 30000 })
    await page.getByRole('button', { name: 'New', exact: true }).click()
    await page.getByRole('menuitem', { name: 'New memory', exact: true }).click()
    const create = page.getByRole('region', { name: 'New memory', exact: true })
    await create.getByRole('textbox', { name: 'Content', exact: true }).fill(factText)
    const selectPersonal = async (container) => {
      await container.getByRole('combobox', { name: 'Scope', exact: true }).click()
      await page.getByRole('option', { name: 'Personal', exact: true }).click()
    }
    await selectPersonal(create)
    await create.getByRole('button', { name: /^Save and confirm/ }).click()
    await list.getByRole('button', { name: factText }).click()
    const details = page.getByRole('complementary', { name: 'Memory details', exact: true })
    await details.getByRole('button', { name: 'Edit', exact: true }).click()
    const revise = page.getByRole('form', { name: 'Edit memory', exact: true })
    await revise.getByRole('textbox', { name: 'Content', exact: true }).fill(editedFactText)
    await revise.getByRole('button', { name: 'Save revision', exact: true }).click()
    await details.getByText(editedFactText, { exact: true }).first().waitFor()
    await details.getByRole('button', { name: 'Close', exact: true }).click()
    await collection.getByRole('button', { name: 'All', exact: true }).click()
    await list.getByRole('button', { name: savedTitle }).click()
    const material = page.getByRole('complementary', { name: 'Material details', exact: true })
    await material.getByRole('button', { name: 'Remember an excerpt', exact: true }).click()
    const excerpt = page.getByRole('form', { name: 'Remember an excerpt', exact: true })
    const remember = excerpt.getByRole('button', { name: /^Remember an excerpt/ })
    assert.ok(await remember.isDisabled())
    await excerpt.getByRole('radio', { name: excerptText }).check()
    await selectPersonal(excerpt)
    await remember.click()
    await excerpt.getByRole('status').filter({ hasText: 'Saved · Across my chats' }).waitFor()
    await excerpt.getByRole('button', { name: 'Close', exact: true }).click()
    await material.getByRole('button', { name: 'Close', exact: true }).click()
    assert.equal(await page.getByRole('button', { name: 'Memory preferences', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Memory preferences', exact: true }).click()
    const preferences = settings.getByRole('region', { name: 'Memory preferences', exact: true })
    await preferences.getByText('Recall confirmed memory', { exact: true }).waitFor()
    assert.equal(await preferences.getByText('Learning settings could not be read.', { exact: true }).count(), 0)
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
  } catch (error) {
    const body = await page.locator('body').ariaSnapshot()
    const client = await page.evaluate(name => window.__DSH_BOOT__?.entries.some(row => row.id === name), bundle)
    throw new Error(redact(`Atlas browser workflow failed (bundle Client present: ${client}): ${JSON.stringify(errors)}\n${body}\n${host.diagnostics()}`), { cause: error })
  }
  assert.deepEqual(errors, [])
  assert.ok(await css.count() > 0)
  const workspaceStyles = page.locator(`style[data-plugin-css^='${bundle}/workspace/']`)
  if (workspaceConfig) assert.ok(await workspaceStyles.count() > 0, 'The replacement Workspace styles were not mounted')
  const notes = (await call(host, catalogEndpoint)).notes
  const captured = notes.find(note => note.text.includes(browserText))
  assert.ok(captured)
  assert.ok(captured.text.includes(`**${browserText}**`))
  const durableSnapshot = notes.map(({ id, text, version }) => ({ id, text, version })).sort((a, b) => a.id.localeCompare(b.id))
  const getMemory = async () => (await call(host, 'atlasMemory/catalog')).entries.sort((a, b) => a.id.localeCompare(b.id))
  const durableMemory = await getMemory()
  assert.equal(durableMemory.length, 2)
  const revised = durableMemory.find(entry => entry.text === editedFactText)
  assert.ok(revised?.history.some(entry => entry.text === factText))
  const excerpt = durableMemory.find(entry => entry.text === excerptText)
  assert.equal(excerpt?.source.text, excerptText)
  assert.deepEqual(excerpt?.scope, { kind: 'personal' })
  assert.equal(excerpt?.status, 'confirmed')
  const verifyReadBack = async () => {
    const actual = (await call(host, catalogEndpoint)).notes.map(({ id, text, version }) => ({ id, text, version }))
    assert.deepEqual(actual.sort((a, b) => a.id.localeCompare(b.id)), durableSnapshot)
    assert.equal(await call(host, 'atlasWorkbench/imagePreview', imagePreview), `data:image/png;base64,${png.data}`)
    assert.deepEqual(await getMemory(), durableMemory)
  }

  await stop()
  host = await start()
  await verifyReadBack()
  await page.goto(host.launchUrl)
  await button.waitFor({ timeout: 30000 })
  await library.click({ timeout: 30000 })
  await list.getByRole('button', { name: excerptText }).waitFor()

  const reactivations = 3
  for (let cycle = 1; cycle <= reactivations; cycle += 1) {
    const errorsBeforeDisable = errors.length
    const responsesBeforeDisable = failedResponses.length
    try {
      const disabled = await call(host, 'pluginManager/setBundleEnabled', { name: bundle, enabled: false })
      assert.equal(disabled.application, 'applied')
      assert.equal((await request(host, catalogEndpoint)).result?.error?.code, 'gateway/definition-unavailable')
      await button.waitFor({ state: 'hidden', timeout: 15000 })
      await library.waitFor({ state: 'hidden' })
      await css.first().waitFor({ state: 'detached', timeout: 15000 })
      await page.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
      const enabled = await call(host, 'pluginManager/setBundleEnabled', { name: bundle, enabled: true })
      assert.equal(enabled.application, 'applied')
      await verifyReadBack()
      await button.waitFor({ timeout: 15000 })
      await library.waitFor()
      if (workspaceConfig) await workspaceStyles.first().waitFor({ state: 'attached' })
    } catch (error) {
      const observed = { errors: errors.slice(errorsBeforeDisable), responses: failedResponses.slice(responsesBeforeDisable) }
      throw new Error(redact(`Atlas Client toggling failed on cycle ${cycle}: ${JSON.stringify(observed)}\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
    }
  }

  // 只拦截 Atlas 单包脚本，以核对下载失败时的数据和刷新恢复。
  const atlasScript = url => url.pathname === '/plugins/' && url.search.startsWith(`??${bundle}/client.js&rev=`)
  const refuseAsset = route => route.fulfill({ status: 404, body: '' })
  const disabled = await call(host, 'pluginManager/setBundleEnabled', { name: bundle, enabled: false })
  assert.equal(disabled.application, 'applied')
  await css.first().waitFor({ state: 'detached' })
  await page.route(atlasScript, refuseAsset)
  let assetRefusals = 0
  try {
    const refused = page.waitForResponse(response => response.status() === 404 && atlasScript(new URL(response.url()))
      && ++assetRefusals === 2)
    const [enabled] = await Promise.all([
      call(host, 'pluginManager/setBundleEnabled', { name: bundle, enabled: true }),
      refused,
    ])
    assert.equal(enabled.application, 'applied')
    assert.equal(await button.count(), 0)
    await verifyReadBack()
  } catch (error) {
    throw new Error(redact(`Atlas script failure did not match the fixture after ${assetRefusals} refused responses\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
  } finally {
    await page.unroute(atlasScript, refuseAsset)
  }
  await page.reload()
  await button.waitFor()
  await library.waitFor()
  await css.first().waitFor({ state: 'attached' })

  const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
  assert.equal(removal.application, 'applied')
  assert.deepEqual(removal.warnings, [])
  const removed = await request(host, catalogEndpoint)
  assert.equal(removed.result?.error?.code, 'gateway/definition-unavailable')
  assert.equal((await request(host, 'atlasMemory/catalog')).result?.error?.code, 'gateway/definition-unavailable')
  await button.waitFor({ state: 'hidden', timeout: 15000 })
  await library.waitFor({ state: 'hidden' })
  await css.first().waitFor({ state: 'detached', timeout: 15000 })

  await stop()
  assert.ok(!cli('--profile', 'web', '--dump-config').includes(bundle))
  install()
  host = await start()
  await verifyReadBack()
  console.log(JSON.stringify({ version: installed.version, authenticatedRpc: true, anonymousStatus: 401,
    browserQuickNote: true, browserPreset: true, richText: true, imageReadBack: true, rejectedStaleWrite: true,
    browserMemoryLibrary: true, browserMemoryRevision: true, browserMaterialExcerpt: true, browserMemoryPreferences: true,
    persistedNotes: notes.length, persistedMemories: durableMemory.length, coldRead: true,
    reactivations, pageReloadRecoveredAfterScript404: true, assetRefusals, workspaceConfigSynced: workspaceConfig, workspaceStylesMounted: workspaceConfig,
    hotRemoval: removal.application, removedEndpoint: removed.result.error.code,
    stylesReleased: true, reinstallRead: true }, null, 2))
}
