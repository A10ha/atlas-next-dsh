import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import WebSocket, { WebSocketServer } from '../../apps/web/node_modules/ws/wrapper.mjs'

const bundle = '@atlas-next/dsh-atlas'
const prefix = 'mcp__atlas-playwright-mcp__'
const managed = 'atlas-role-browser-fixture'

async function sessionArchive(host, id) {
  const url = new URL('/api/session.export', host.origin)
  url.searchParams.set('sessionId', id)
  url.searchParams.set('includeDescendants', 'false')
  const response = await fetch(url, { headers: { cookie: host.cookie }, signal: AbortSignal.timeout(30000) })
  assert.equal(response.status, 200, `Export ${id}`)
  return unzipSync(new Uint8Array(await response.arrayBuffer()))
}

/** 从原版 profile 验证真实 Chromium、Session 归属和切换预设的行为。 */
export async function verifyBrowser({ browser, start, stop, cli, call, tarball, runDirectory, acknowledgePreview, redact, browserCache }) {
  const fixturePages = new Set(['/first', '/second', '/switched', '/managed'])
  const server = createServer((req, res) => {
    if (!fixturePages.has(req.url)) {
      res.writeHead(404).end()
      return
    }
    const name = req.url.slice(1)
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<title>Atlas fixture ${name}</title><h1>Atlas fixture ${name}</h1>
      <script>globalThis.atlasProbe = new WebSocket('ws://' + location.host + location.pathname)</script>`)
  })
  const sockets = new WebSocketServer({ server })
  const browserPages = new EventEmitter()
  sockets.on('connection', (socket, request) => {
    browserPages.emit(request.url, socket)
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const patch = join(runDirectory, 'browser.overlay.yml')
  try {
    const config = browserCache === undefined ? { headless: true, executablePath: browser.browserType().executablePath() } : { headless: true }
    await writeFile(patch, JSON.stringify([
      { id: 'atlas-browser', config },
      { insert: [
        { id: 'atlas-browser-probe', name: fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/browser-probe.mjs', import.meta.url)), config: { origin } },
      ] },
    ]), { flag: 'wx' })
    await start()
    await stop()
    cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
    let host
    const probe = (method, args) => call(host, `atlasBrowserProbe/${method}`, args)
    const open = (preset, id = null) => probe('open', { preset, id })
    const send = (id, name = null, args = {}) => probe('send', { id, name, args })
    if (browserCache !== undefined) {
      const empty = join(runDirectory, 'empty-chromium-cache')
      await mkdir(empty)
      browserCache.select(empty)
      host = await start(patch)
      const session = await open('browser')
      const failed = await send(session, 'browser_navigate', { url: origin + '/first' })
      assert.equal(failed.result?.isError, true, JSON.stringify(failed.result))
      const message = failed.result.content.find(item => item.type === 'text')?.text
      assert.match(message, /Browser "chrome-for-testing" is not installed/u)
      assert.ok(message.includes(empty))
      const ordinary = await open('standard')
      assert.deepEqual((await send(ordinary)).tools, [])
      await probe('close', { id: ordinary })
      await probe('close', { id: session })
      await stop()
      browserCache.select(browserCache.path)
    }
    host = await start(patch)
    const navigate = async (id, path) => {
      const [[connection], navigation] = await Promise.all([
        once(browserPages, path, { signal: AbortSignal.timeout(30000) }),
        send(id, 'browser_navigate', { url: origin + path }),
      ])
      assert.ok(navigation.tools.includes(prefix + 'browser_navigate'), JSON.stringify(navigation))
      assert.equal(navigation.result?.isError, false, JSON.stringify(navigation.result))
      assert.ok(JSON.stringify(navigation.result).includes(`Atlas fixture ${path.slice(1)}`))
      return { connection, navigation }
    }
    const expectClosed = async socket => {
      if (socket.readyState !== WebSocket.CLOSED) {
        await once(socket, 'close', { signal: AbortSignal.timeout(15000) })
      }
      assert.equal(socket.readyState, WebSocket.CLOSED)
    }
    const catalog = await call(host, 'atlasRoles/catalog')
    assert.deepEqual([...catalog.builtInRoleIds].sort(), ['browser', 'purge'])
    assert.equal(catalog.defaultId, 'standard')
    const base = catalog.roles.find(role => role.id === 'atlas-role-standard')
    assert.ok(base)
    await call(host, 'atlasRoles/save', { request: { ifRevision: null, role: { ...base, id: managed, name: 'Browser switch fixture', skills: { mode: 'none', names: [] } } } })
    await acknowledgePreview(host)
    const page = await browser.newPage({ locale: 'en-US' })
    const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
    await page.addLocatorHandler(onboarding, dialog =>
      dialog.getByRole('button', { name: 'Close', exact: true }).evaluateAll(buttons => { buttons[0]?.click() }))
    try {
      await page.goto(host.launchUrl)
      await page.getByRole('button', { name: 'Standard mode', exact: true }).click()
      await page.getByRole('menuitem', { name: /^浏览器助理/u }).click()
      await page.getByRole('button', { name: '浏览器助理', exact: true }).waitFor()
    } catch (error) {
      throw new Error(redact(await page.locator('body').ariaSnapshot()), { cause: error })
    } finally { await page.close() }

    const ordinary = await open('standard')
    assert.deepEqual((await send(ordinary)).tools, [])
    const verifiesRollback = cli('--version').includes('0.2.3-alpha.3')
    if (verifiesRollback) {
      const rejected = await open('standard')
      const previous = await probe('selection', { id: rejected })
      await probe('rejectSelection', { id: rejected })
      await assert.rejects(() => probe('pick', { id: rejected, preset: 'browser' }), /Controlled browser preparation failure/u)
      assert.deepEqual(await probe('selection', { id: rejected }), previous)
      const afterRollback = await send(rejected)
      assert.deepEqual(afterRollback.tools, [])
      assert.equal(afterRollback.atlasMcpPolicy, false)
      await probe('close', { id: rejected })
    }
    const first = await open('browser'), second = await open('browser')
    const firstPage = await navigate(first, '/first')
    const secondPage = await navigate(second, '/second')
    for (const [session, present, absent] of [[first, 'first', 'second'], [second, 'second', 'first']]) {
      const tabs = await send(session, 'browser_tabs', { action: 'list' })
      assert.ok(JSON.stringify(tabs.result).includes(`${origin}/${present}`))
      assert.ok(!JSON.stringify(tabs.result).includes(`${origin}/${absent}`))
    }
    const image = await send(first, 'browser_take_screenshot', { type: 'png' })
    assert.equal(image.result?.isError, false, JSON.stringify(image.result))
    assert.equal(image.attachments.length, 1, JSON.stringify(image.result))
    const [shot] = image.attachments
    assert.equal(shot.type, 'image/png')
    assert.ok(shot.bytes > 0)
    console.log('Chromium sessions are isolated and the native attachment store reads the screenshot.')
    await probe('close', { id: first })
    await expectClosed(firstPage.connection)
    assert.equal(secondPage.connection.readyState, WebSocket.OPEN)
    await stop()
    await expectClosed(secondPage.connection)
    host = await start(patch)
    assert.equal(await open('browser', first), first)
    const fresh = await send(first, 'browser_tabs', { action: 'list' })
    assert.equal(fresh.result?.isError, false, JSON.stringify(fresh.result))
    assert.ok(!JSON.stringify(fresh.result).includes(`${origin}/first`))
    console.log('Restored the Session with a fresh browser.')

    const blank = await open('standard')
    assert.equal(await probe('pick', { id: blank, preset: 'browser' }), 'browser')
    const switchedPage = await navigate(blank, '/switched')
    assert.equal(switchedPage.navigation.atlasMcpPolicy, true)
    const selected = await open('browser')
    assert.equal(await probe('pick', { id: selected, preset: 'standard' }), 'standard')
    const afterLeaving = await send(selected, 'browser_tabs', { action: 'list' })
    assert.deepEqual(afterLeaving.tools, [])
    assert.equal(afterLeaving.result, null)
    assert.equal(afterLeaving.atlasMcpPolicy, false)
    const flipped = await open('standard')
    for (const preset of ['browser', 'standard', 'browser']) assert.equal(await probe('pick', { id: flipped, preset }), preset)
    const latest = await send(flipped, 'browser_tabs', { action: 'list' })
    assert.equal(latest.result?.isError, false, JSON.stringify(latest))
    assert.ok(!JSON.stringify(latest.result).includes(origin))
    const fromAtlas = await open(managed)
    assert.equal(await probe('pick', { id: fromAtlas, preset: 'browser' }), 'browser')
    const managedPage = await navigate(fromAtlas, '/managed')
    const toAtlas = await open('browser')
    assert.equal(await probe('pick', { id: toAtlas, preset: managed }), managed)
    assert.deepEqual((await send(toAtlas)).tools, [])
    assert.equal(switchedPage.connection.readyState, WebSocket.OPEN)
    assert.equal(managedPage.connection.readyState, WebSocket.OPEN)
    assert.equal(await probe('removeProvider'), true)
    await Promise.all([expectClosed(switchedPage.connection), expectClosed(managedPage.connection)])
    assert.deepEqual((await send(first)).tools, [])
    for (const id of [first, blank, selected, flipped, fromAtlas, toAtlas]) await probe('close', { id })
    const removed = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removed.application, 'applied')
    const presets = await call(host, 'agentPresets/list')
    assert.equal(presets.presets.some(preset => preset.id === 'browser'), false)
    const native = await open('standard')
    assert.deepEqual((await send(native)).tools, [])
    await probe('close', { id: native })
    await stop()
    host = await start()
    const firstArchive = await sessionArchive(host, first)
    const secondArchive = await sessionArchive(host, second)
    const screenshotPath = `media/${shot.id}.png`
    assert.equal(firstArchive[screenshotPath]?.byteLength, shot.bytes)
    assert.equal(createHash('sha256').update(firstArchive[screenshotPath]).digest('hex'), shot.sha256)
    assert.equal(secondArchive[screenshotPath], undefined)
    console.log(JSON.stringify({ installed: true, nativePresetPicker: true, ordinaryExcluded: true, nativeTools: true, twoIsolatedSessions: true,
      screenshotAttachment: true, coldSessionFreshBrowser: true, firstRequestAfterSwitchUsedBrowser: true,
      switchedOutToolDefinitionsRemoved: true, repeatedSelectionUsedLatestPreset: true,
      managedRoleSwitchReleasedPreviousScope: true, ...(verifiesRollback ? { failedSelectionRolledBack: true } : {}),
      closedSessionReleasedPage: true, otherSessionStayedOpen: true, hostStopReleasedPage: true,
      providerUnloaded: true, providerUnloadReleasedPages: true, hotRemoval: removed.application,
      nativePresetStillUsable: true, screenshotExportedAfterUninstall: true, otherSessionExcludedScreenshot: true,
      ...(browserCache === undefined ? {} : { missingChromiumReported: true, chromiumDiscoveredWithoutExecutableOverride: true }) }, null, 2))
  } finally {
    await stop()
    for (const socket of sockets.clients) socket.terminate()
    await new Promise((resolve, reject) => { sockets.close(error => error ? reject(error) : resolve()) })
    server.closeAllConnections()
    await new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()) })
  }
}
