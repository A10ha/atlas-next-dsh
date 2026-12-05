/** 检查原版工作区偏好在 Atlas 安装、运行、卸载及重装期间的生效值。 */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const nativeId = 'ui-workspace'
const atlasId = 'atlas-workbench'
const nativePackage = '@deepseek-ai/dsh-client-ui-workspace'
const atlasPackage = '@atlas-next/dsh-atlas'

export async function verifyWorkspacePreferences({ browser, start, stop, cli, call, acknowledgePreview, runDirectory, tarball, stageSnapshot }) {
  assert.equal(cli('--version').trim(), '0.2.3-alpha.3', 'This stock host must supply synced Workspace config')
  const patch = join(runDirectory, 'home', 'profiles', 'web', 'cordis.patch.yml')
  const nativeLimit = 3
  const atlasLimit = 1
  const sessions = ['a', 'b', 'c', 'd'].map(letter => 'workspace-limit-' + letter)
  for (const id of sessions) await stageSnapshot('atlas-memory-governance', id)
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  let host = await start()
  await acknowledgePreview(host)
  const update = (ns, patch) => call(host, 'settings/update', { ns, patch })
  const form = async (ns) => (await call(host, 'settings/describe')).namespaces.find(row => row.ns === ns)
  assert.equal((await update(nativeId, { recentViewLimit: nativeLimit })).value.recentViewLimit, nativeLimit)
  const savedPatch = await readFile(patch, 'utf8')

  const page = await browser.newPage({ locale: 'en-US' })
  try {
    await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }),
      dialog => dialog.getByRole('button', { name: 'Close', exact: true }).evaluateAll(buttons => buttons[0]?.click()))
    const graphs = []
    const subscriptions = new Set()
    let baselines = 0
    page.on('websocket', socket => {
      const streams = new Map()
      subscriptions.add(streams)
      socket.on('close', () => subscriptions.delete(streams))
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const frame = JSON.parse(payload)
        if (frame.type === 'cancel') streams.delete(frame.streamId)
        if (frame.type !== 'open' || frame.endpoint !== 'session/follow') return
        const id = frame.payload?.args?.request?.address?.sessionId
        if (sessions.includes(id)) streams.set(frame.streamId, id)
      })
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') return
        const { type, value, streamId } = JSON.parse(payload)
        if (type === 'end' || type === 'error') streams.delete(streamId)
        if (type !== 'item' || value?.graph === undefined) return
        if (value.type === 'baseline') baselines += 1
        if (value.type === 'graph') graphs.push(value.graph)
      })
    })
    const bootLimit = async (name) => {
      await page.goto(host.launchUrl)
      return page.evaluate(name => window.__DSH_BOOT__?.entries.find(row => row.id === name)?.config?.recentViewLimit, name)
    }
    const waitForPublished = async (start, expected, saveDelay) => {
      const expires = Date.now() + 10000
      while (Date.now() < expires) {
        const config = graphs.slice(start).flatMap(graph => graph.entries)
          .filter(row => row.id === atlasPackage).at(-1)?.config
        if (config?.recentViewLimit === expected && config.captureSaveDelayMs === saveDelay) return
        await delay(75)
      }
      const observed = graphs.slice(start).flatMap(graph => graph.entries)
        .filter(row => row.id === atlasPackage).map(row => row.config)
      assert.fail(`The owner browser did not receive recentViewLimit=${expected} with captureSaveDelayMs=${saveDelay}: ${JSON.stringify(observed)}`)
    }
    const waitForFollowing = async (expected) => {
      const following = () => [...new Set([...subscriptions].flatMap(entries => [...entries.values()]))].sort()
      const wanted = [...expected].sort()
      const expires = Date.now() + 12000
      while (Date.now() < expires) {
        if (JSON.stringify(following()) === JSON.stringify(wanted)) return
        await delay(75)
      }
      assert.deepEqual(following(), wanted, 'The stock Workspace did not retain the expected conversation streams')
    }
    assert.equal(await bootLimit(nativePackage), nativeLimit)
    await stop()
    install()
    host = await start()
    assert.equal(await readFile(patch, 'utf8'), savedPatch)
    assert.equal((await form(atlasId))?.value.recentViewLimit, nativeLimit, 'Atlas should inherit the existing native Workspace preference')
    const beforeAtlas = baselines
    assert.equal(await bootLimit(atlasPackage), nativeLimit)
    await page.getByRole('button', { name: 'Quick note', exact: true }).waitFor()
    const expires = Date.now() + 10000
    while (baselines === beforeAtlas && Date.now() < expires) await delay(75)
    assert.ok(baselines > beforeAtlas, 'The owner browser has no initial plugin-events graph')

    let published = graphs.length
    const edited = await update(atlasId, { captureSaveDelayMs: 825 })
    assert.equal(edited.value.recentViewLimit, nativeLimit)
    await waitForPublished(published, nativeLimit, 825)

    await page.getByRole('button', { name: 'View options', exact: true }).click()
    await page.getByText('In one list', { exact: true }).click()
    for (const id of sessions) {
      await page.locator(`[data-sidebar-list-area] [data-row-key="session:${id}"]`).click({ timeout: 12000 })
      await page.locator(`[data-conversation-content][data-conversation-session="${id}"]`).waitFor()
    }
    await waitForFollowing(sessions)

    published = graphs.length
    const override = await update(atlasId, { recentViewLimit: atlasLimit })
    assert.equal(override.value.recentViewLimit, atlasLimit)
    await waitForPublished(published, atlasLimit, 825)
    await waitForFollowing(sessions.slice(-(atlasLimit + 1)))
    assert.equal(await bootLimit(atlasPackage), atlasLimit)

    const removed = await call(host, 'pluginManager/removeBundle', { name: atlasPackage })
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal((await form(nativeId))?.value.recentViewLimit, nativeLimit)
    assert.equal(await bootLimit(nativePackage), nativeLimit)

    await stop()
    install()
    host = await start()
    assert.equal((await form(atlasId))?.value.recentViewLimit, atlasLimit)
    assert.equal(await bootLimit(atlasPackage), atlasLimit)

    await stop()
    await writeFile(patch, savedPatch + `- id: ${atlasId}\n  config: !!js '({ recentViewLimit: 0 })'\n`)
    host = await start()
    assert.equal((await form(atlasId))?.value.recentViewLimit, 0)
    assert.equal(await bootLimit(atlasPackage), 0)
    console.log(JSON.stringify({ nativeLimit, inheritedByAtlas: true, unrelatedSettingsKeptInheritedLimit: true,
      liveBrowserConfig: true, browserRetainedViews: [nativeLimit, atlasLimit], atlasOverride: atlasLimit,
      nativeValueAfterRemoval: nativeLimit, atlasValueAfterReinstall: atlasLimit, expressionOverride: 0 }))
  } finally { await page.close() }
}
