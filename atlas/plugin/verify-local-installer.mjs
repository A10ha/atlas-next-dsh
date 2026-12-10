import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const bundle = '@atlas-next/dsh-atlas'
const catalog = 'atlasWorkbench/catalog'

/** 从原版插件界面安装本地归档，验证冷启动、卸载和重装后的资料。 */
export async function verifyLocalInstaller({ browser, start, stop, call, request, readEvents, tarball, workspace, acknowledgePreview, redact }) {
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
  let host = await start()
  await acknowledgePreview(host)
  const title = 'Native session before local Atlas installation'
  const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
  await call(host, 'session/rename', { request: { sessionId, title } })
  const installed = async () => (await call(host, 'pluginManager/listBundles')).find(row => row.name === bundle)
  assert.equal(await installed(), undefined)

  const page = await browser.newPage({ locale: 'en-US' })
  const plugins = page.getByRole('button', { name: 'Plugins', exact: true })
  const quickNote = page.getByRole('button', { name: 'Quick note', exact: true })
  const bundleCard = page.locator(`[data-plugin-package="${bundle}"]`)
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog =>
    dialog.getByRole('button', { name: 'Close', exact: true }).click())

  const install = async () => {
    await page.goto(host.launchUrl)
    await plugins.click()
    await page.getByRole('button', { name: 'Add plugin', exact: true }).click()
    const existing = page.getByRole('menuitem', { name: /^Install a third-party plugin/u })
    const form = page.getByRole('dialog', { name: 'Add plugin', exact: true })
    await existing.or(form).waitFor()
    if (await existing.isVisible()) await existing.click()
    await form.getByRole('textbox', { name: 'Package name or address' }).fill(tarball)
    await form.getByRole('button', { name: 'Install', exact: true }).click()
    await page.locator('[data-install-phase="done"], [data-install-phase="failed"]').waitFor({ timeout: 150000 })
    const done = page.locator('[data-install-phase="done"]')
    assert.ok(await done.isVisible(), await page.locator('[role="dialog"]').ariaSnapshot())
    assert.equal((await installed())?.version, manifest.version)
    assert.equal((await installed())?.enabled, false)
    await page.getByRole('button', { name: 'Enable now', exact: true }).click()
    await quickNote.waitFor()
    assert.equal((await installed())?.enabled, true)
  }

  try {
    await install()
    const note = await call(host, 'atlasWorkbench/saveNote', { request: {
      title: 'A note saved after local installation', text: 'Synthetic macOS installation fixture.',
      color: 'neutral', pinned: false, assets: [], ifVersion: null,
    } })
    await stop()
    host = await start()
    const native = await call(host, 'session/list', { _request: {} })
    assert.ok(native.items.some(row => row.sessionId === sessionId), 'The existing native session is listed after enabling Atlas')
    await call(host, 'atlasChannels/catalog')
    await call(host, 'atlasDashboard/snapshot')
    assert.equal((await call(host, catalog)).notes[0]?.id, note.id)
    await page.goto(host.launchUrl)
    await quickNote.waitFor()
    await plugins.click()
    await bundleCard.getByRole('button', { name: 'View Atlas', exact: true }).click()
    await page.getByRole('button', { name: 'Uninstall Atlas', exact: true }).click()
    const confirmation = page.getByRole('dialog', { name: 'Uninstall "Atlas"?', exact: true })
    const [removal] = await Promise.all([
      page.waitForResponse('**/api/pluginManager/removeBundle', { timeout: 150000 }),
      confirmation.getByRole('button', { name: 'Uninstall', exact: true }).click(),
    ])
    assert.equal((await removal.json()).result?.value?.application, 'applied')
    assert.equal(await installed(), undefined)
    await quickNote.waitFor({ state: 'hidden' })
    assert.equal((await request(host, catalog)).result?.error?.code, 'gateway/definition-unavailable')
    await stop()
    host = await start()
    assert.match(JSON.stringify((await readEvents(host, sessionId)).result?.value), /Native session before local Atlas installation/u)
    await install()
    assert.equal((await call(host, catalog)).notes[0]?.id, note.id)
    console.log(JSON.stringify({ host: manifest.engines.dsh, bundle: manifest.version, installedAndEnabledInBrowser: true,
      coldRead: true, removedInBrowser: true, nativeSessionPreserved: true, reinstallRead: true }))
  } catch (error) {
    throw new Error(redact(await page.locator('body').ariaSnapshot()), { cause: error })
  } finally {
    await page.close()
  }
}
