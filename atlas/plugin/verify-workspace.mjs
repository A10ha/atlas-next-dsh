import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const ordinary = 'phase-one-atlas-ordinary-workspace'
const bot = 'phase-one-atlas-retired-bot'

/** 原版工作区分组验收使用已归档 Bot 身份，独立于平台连接。 */
export async function verifyWorkspace({ browser, start, stop, cli, call, tarball, runDirectory, acknowledgePreview, stageSnapshot }) {
  await start()
  await stop()
  await stageSnapshot('atlas-memory-governance', ordinary)
  await stageSnapshot('atlas-memory-governance', bot)
  cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  const patch = join(runDirectory, 'workspace.overlay.yml')
  const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/workspace-probe.mjs', import.meta.url))
  await writeFile(patch, JSON.stringify([{ insert: [{
    id: 'atlas-workspace-fixture', name: fixture, config: { cwd: join(runDirectory, 'workspace'), ordinary, bot },
  }] }]), { flag: 'wx' })
  let host = await start(patch)
  await acknowledgePreview(host)
  assert.deepEqual((await call(host, 'atlasChannels/catalog')).sessionIds, [bot], host.diagnostics())
  const before = await call(host, 'session/list', { _request: {} })
  assert.ok(before.items.some(row => row.sessionId === bot))
  const page = await browser.newPage({ locale: 'en-US' })
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Preview Notice', exact: true }), dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
  const row = id => page.locator(`[data-sidebar-list-area] [data-row-key="session:${id}"]`)
  const view = async name => {
    await page.getByRole('button', { name: 'View options', exact: true }).click()
    await page.getByText(name, { exact: true }).click()
  }
  try {
    await page.goto(host.launchUrl)
    for (const name of ['In one list', 'Workspace Tree']) {
      await view(name)
      if (name === 'Workspace Tree') {
        const group = page.getByRole('treeitem', { name: 'workspace', exact: true })
        await group.waitFor({ timeout: 15000 })
        if (await group.getAttribute('aria-expanded') === 'false') await group.click()
      }
      await row(ordinary).waitFor({ timeout: 15000 })
      assert.equal(await row(bot).count(), 0)
    }
    await row(ordinary).click()
    await page.locator(`[data-conversation-content][data-conversation-session="${ordinary}"]`).waitFor({ timeout: 15000 })
    const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removal.application, 'applied')
    await stop()
    host = await start()
    await page.goto(host.launchUrl)
    await view('In one list')
    await row(bot).waitFor({ timeout: 15000 })
    await row(ordinary).waitFor({ timeout: 15000 })
    await row(bot).click()
    await page.locator(`[data-conversation-content][data-conversation-session="${bot}"]`).waitFor({ timeout: 15000 })
    console.log(JSON.stringify({ workspaceTree: true, flatList: true, ordinarySessionOpened: true,
      botStillInNativeSessionList: true, nativeWorkspaceRestoredAfterRemoval: true }, null, 2))
  } catch (error) {
    throw new Error(`${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`, { cause: error })
  } finally { await page.close() }
}
