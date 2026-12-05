/** 用环回 Relay 驱动官方 LiveShare 和实际安装的 Atlas 包。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const atlas = '@atlas-next/dsh-atlas'
const sharePlugin = '@deepseek-ai/dsh-experimental-liveshare'
const actor = { providerId: 'fixture', tenantId: 'fixture-tenant', subjectId: 'admitted-reader' }
const title = 'Portable LiveShare fixture'
const sharedText = 'Synthetic message visible in the shared session'
const privateText = 'Synthetic message held in the private session'
const noteText = 'Synthetic note owned by the profile'
const factText = 'Synthetic fact owned by the profile'
const privateMethods = [
  ['atlasWorkbench/catalog'], ['atlasMemory/catalog'], ['atlasDecision/status'], ['atlasLearning/status'],
  ['atlasRoles/catalog'], ['atlasResources/catalog'], ['atlasChannels/catalog'], ['atlasCosts/catalog'],
  ['atlasBalances/catalog'], ['atlasDashboard/snapshot'], ['atlasRecovery/status'],
  ['atlasDashboard/checkModel', { provider: 'deepseek-official', model: 'deepseek-flash' }],
  ['atlasHistory/searchMessages', { request: { query: 'Synthetic', kind: 'all', role: 'user', limit: 10 } }],
]

async function waitForGateway(sockets, peer) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const socket = [...sockets.clients].find(socket => socket.readyState === 1)
    if (socket !== undefined) return socket
    await delay(100)
  }
  assert.fail(`The original DSH LiveShare gateway did not register\n${peer.diagnostics()}`)
}

function refused(reply) {
  return reply.status === 403 || reply.body?.result?.error?.code === 'remote-access/denied'
}

export async function verifyLiveshare({ browser, start, stop, cli, request, call, bin, runDirectory, tarball }) {
  const native = createRequire(await realpath(bin))
  const runtime = createRequire(native.resolve(sharePlugin))
  const { WebSocketServer } = runtime('ws')
  const { identityKeyOf, viewerCarrierScript } = await import(runtime.resolve('@deepseek-ai/dsh-experimental-liveshare-protocol'))
  const gatewayToken = randomUUID()
  const shareId = randomUUID()
  const identity = identityKeyOf(actor)
  let authority = { type: 'share-access-state', version: 1, accessMode: 'selected', allowedSubjectIds: [identity], sessionMode: 'view' }
  let healthReads = 0
  let viewSessionId
  let gateway
  let nextId = 0
  const pending = new Map()
  const sentBrowserMethods = new Set()
  const send = (socket, request) => new Promise((resolve, reject) => {
    const id = ++nextId
    if (socket?.readyState !== 1) { reject(new Error('The fixture share is offline')); return }
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`The LiveShare owner did not answer ${request.op}`))
    }, 12000)
    pending.set(id, frame => { clearTimeout(timer); resolve(frame) })
    socket.send(JSON.stringify({ type: 'share-rpc', id, actor, body: request }))
  })
  const writeJson = (response, code, body) => response.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const serve = async (req, res) => {
    const { pathname: path, search } = new URL(req.url, 'http://127.0.0.1')
    if (path === '/__liveshare/owner-credential') {
      writeJson(res, 200, { supported: false })
    } else if (path === '/__liveshare/requests' && req.headers.authorization === `Bearer ${gatewayToken}`) {
      healthReads += 1
      writeJson(res, 200, { ...authority, requests: [] })
    } else if (path === '/__liveshare/context') {
      writeJson(res, 200, { shareId, sessionId: viewSessionId, viewer: actor, capabilities: { online: true, sessionMode: 'view' } })
    } else if (path === '/health') {
      writeJson(res, 200, { release_id: 'local-fixture' })
    } else if (path === '/__share/rpc' && req.method === 'POST') {
      const body = await json(req)
      if (body.op === 'call') sentBrowserMethods.add(body.body?.method)
      const result = await send(gateway, body)
      writeJson(res, result.status, result.body ?? {})
    } else if (req.method === 'GET' && (path === '/' || /^\/(assets|plugins)\//u.test(path))) {
      const result = await send(gateway, { op: 'asset', path: path === '/' ? '' : path.slice(1) + search })
      if (result.status !== 200) { writeJson(res, result.status, result.body); return }
      const bytes = Buffer.from(result.body.base64, 'base64')
      const body = path !== '/' ? bytes : bytes.toString('utf8').replace(/<head>/iu, head => head + '<script>'
        + viewerCarrierScript({ basePath: '', shareId, sessionId: viewSessionId, readTimeoutMs: 8000 }) + '</script>')
      res.writeHead(200, { 'content-type': result.body.contentType }).end(body)
    } else res.writeHead(404).end()
  }
  const server = createServer((req, res) => {
    void serve(req, res).catch(error => {
      if (!res.headersSent) writeJson(res, 502, { error: error.message })
      else res.destroy()
    })
  })
  const sockets = new WebSocketServer({ noServer: true })
  let socketRegistrations = 0
  server.on('upgrade', (req, raw, head) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname !== '/__tunnel_gateway__' || url.searchParams.get('shareId') !== shareId
      || req.headers.authorization !== `Bearer ${gatewayToken}`) { raw.destroy(); return }
    sockets.handleUpgrade(req, raw, head, socket => {
      socketRegistrations += 1
      gateway = socket
      socket.on('message', bytes => {
        const frame = JSON.parse(String(bytes))
        if (frame.type === 'share-rpc-res' && pending.has(frame.id)) {
          pending.get(frame.id)(frame)
          pending.delete(frame.id)
        }
      })
      socket.send(JSON.stringify(authority))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const relay = `http://127.0.0.1:${server.address().port}`
  const viewer = (socket, method, args = {}) => send(socket, { op: 'call', path: '/api/' + method,
    body: { type: 'client-request', rpcId: randomUUID(), method, payload: { args } } })
  const historyFixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/history-probe.mjs', import.meta.url))

  try {
    const seed = join(runDirectory, 'seed.overlay.yml')
    await writeFile(seed, JSON.stringify([{ insert: [{ id: 'atlas-history-probe', name: historyFixture }] }]))
    let host = await start(seed)
    const shared = await call(host, 'atlasHistoryProbe/seed', { kind: 'first', messages: [sharedText] })
    viewSessionId = shared.id
    const privateSession = await call(host, 'atlasHistoryProbe/seed', { kind: 'second', messages: [privateText] })
    await stop()
    cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')

    const ownerStateFile = join(runDirectory, 'owner.json')
    await writeFile(ownerStateFile, JSON.stringify({ instanceId: 'atlas-portable-fixture', relayUrl: relay,
      shares: [{ shareId, sessionId: shared.id, sessionTitle: title, relay, gatewayToken,
        createdAt: new Date().toISOString(), accessMode: 'selected', allowedSubjectIds: [identity], sessionMode: 'view' }],
    }), { mode: 0o600 })
    const patch = join(runDirectory, 'liveshare.overlay.yml')
    await writeFile(patch, JSON.stringify([{ insert: [
      { id: 'atlas-history-probe', name: historyFixture },
      { id: 'liveshare-share-host', name: sharePlugin, config: { ownerStateFile } },
    ] }]))
    host = await start(patch)
    const socket = await waitForGateway(sockets, host)

    const note = { title: 'Owner note', text: noteText, color: 'neutral', pinned: false, assets: [] }
    const saved = await call(host, 'atlasWorkbench/saveNote', { request: { ...note, ifVersion: null } })
    const fact = await call(host, 'atlasMemory/create', { request: { kind: 'fact', scope: { kind: 'personal' },
      title: 'Owner fact', text: factText, source: { text: factText, label: 'Fixture' }, candidate: false } })
    assert.equal(fact.ok, true)
    assert.ok(JSON.stringify(await call(host, 'atlasMemory/catalog')).includes(factText))
    assert.ok(JSON.stringify(await call(host, 'atlasWorkbench/catalog')).includes(noteText))
    const backup = await call(host, 'atlasRecovery/createBackup')
    const methods = [...privateMethods, ['atlasRecovery/download', { id: backup.id }]]
    const sharePolicy = () => call(host, 'atlasHistoryProbe/sharePolicy', { shareId, actor, sessionId: shared.id })
    const access = await sharePolicy()
    const samples = [...methods.map(([method]) => method), 'atlasWorkbench/saveNote']
    for (const method of samples) assert.ok(access.endpoints.includes(method), `Missing registered endpoint: ${method}`)
    assert.ok(access.endpoints.length > samples.length)
    assert.equal(access.visibleSession, 'allow')
    assert.deepEqual(access.exposed, [], 'The viewer policy permits an Atlas endpoint')

    const events = id => ({ request: { address: { kind: 'session', sessionId: id }, maxMessages: 20 } })
    const visible = await viewer(socket, 'session/events', events(shared.id))
    assert.equal(visible.body?.result?.ok, true, JSON.stringify(visible))
    assert.ok(JSON.stringify(visible).includes(sharedText))
    const hidden = await viewer(socket, 'session/events', events(privateSession.id))
    assert.ok(refused(hidden), JSON.stringify(hidden))
    assert.ok(!JSON.stringify(hidden).includes(privateText))
    for (const [method, args] of methods) {
      await call(host, method, args)
      assert.equal((await request(host, method, args, false)).status, 401, method)
      const denied = await viewer(socket, method, args)
      assert.ok(refused(denied), `${method}: ${JSON.stringify(denied)}`)
      assert.ok(!JSON.stringify(denied).includes(noteText) && !JSON.stringify(denied).includes(factText), method)
    }
    const edit = { request: { ...note, id: saved.id, ifVersion: saved.version, text: 'Attempted by the read-only fixture' } }
    assert.equal((await request(host, 'atlasWorkbench/saveNote', edit, false)).status, 401)
    assert.ok(refused(await viewer(socket, 'atlasWorkbench/saveNote', edit)))
    assert.deepEqual((await call(host, 'atlasWorkbench/catalog')).notes.find(note => note.id === saved.id), saved)
    console.log('Original LiveShare delivered the shared history and refused the full owner-only Atlas API sample.')

    const page = await browser.newPage({ locale: 'en-US' })
    try {
      await page.goto(`${relay}/?shareId=${shareId}`)
      await page.getByText(sharedText, { exact: true }).first().waitFor({ timeout: 30000 })
      assert.equal(await page.getByRole('button', { name: 'Quick note', exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Memory library', exact: true }).count(), 0)
      assert.deepEqual([...sentBrowserMethods].filter(method => method?.startsWith('atlas')).sort(), [])
      console.log('Chromium read the shared conversation with owner-only Atlas UI absent and no private Atlas requests.')
    } catch (error) {
      throw new Error(`LiveShare viewer browser could not open the shared conversation\n${(await page.locator('body').ariaSnapshot()).slice(0, 2600)}`, { cause: error })
    } finally { await page.close() }

    authority = { ...authority, version: 2, allowedSubjectIds: [] }
    socket.send(JSON.stringify(authority))
    assert.ok(refused(await viewer(socket, 'session/events', events(shared.id))), 'Revoked viewer kept reading')
    authority = { ...authority, version: 3, allowedSubjectIds: [identity] }
    socket.send(JSON.stringify(authority))
    assert.equal((await viewer(socket, 'session/events', events(shared.id))).body?.result?.ok, true)

    const removed = await call(host, 'pluginManager/removeBundle', { name: atlas })
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal((await request(host, 'atlasMemory/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    assert.deepEqual(await sharePolicy(), { endpoints: [], visibleSession: 'allow', exposed: [] })
    assert.equal((await viewer(socket, 'session/events', events(shared.id))).body?.result?.ok, true)
    assert.ok(healthReads > 0)
    assert.equal(socketRegistrations, 1)
    console.log(JSON.stringify({ ownerAndViewerScope: true, registeredAtlasEndpointsDeniedByPolicy: access.endpoints.length,
      privateMethodsDenied: methods.length, viewerEditDenied: true, revoked: true,
      regranted: true, hotRemoval: removed.application, shareReadsSurvivedRemoval: true }))
  } finally {
    await stop()
    for (const socket of sockets.clients) socket.terminate()
    await new Promise((resolve, reject) => server.close(error => { if (error) reject(error); else resolve() }))
    await new Promise((resolve) => sockets.close(() => resolve()))
  }
}
