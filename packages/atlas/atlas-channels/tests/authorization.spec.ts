import { createServer, type IncomingHttpHeaders } from 'node:http'
import { once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { nodeFixture, openHarness } from './harness.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function platform() {
  const requests: Array<{ path: string; method: string; headers: IncomingHttpHeaders; body: string }> = []
  const sent: string[] = []
  let status: Record<string, unknown> = { status: 'wait' }
  let updates: unknown[] = []
  let hold = false
  const held: Array<(value: Record<string, unknown>) => void> = []
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        if (!Buffer.isBuffer(chunk)) throw new Error('Expected HTTP bytes')
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks).toString('utf8')
      const path = request.url ?? ''
      requests.push({ path, method: request.method ?? '', headers: request.headers, body })
      let result: Record<string, unknown> = {}
      if (path.startsWith('/ilink/bot/get_bot_qrcode?'))
        result = { qrcode: 'synthetic-qr-session', qrcode_img_content: 'https://weixin.qq.com/synthetic-qr-content' }
      else if (path.startsWith('/ilink/bot/get_qrcode_status?'))
        result = hold ? await new Promise<Record<string, unknown>>(resolve => held.push(resolve)) : status
      else if (path === '/ilink/bot/getupdates') {
        result = { msgs: updates, get_updates_buf: 'synthetic-cursor' }
        updates = []
      }
      else if (path === '/ilink/bot/sendmessage') {
        sent.push(body)
        result = { message_id: 'synthetic-delivery', ret: 0 }
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(result))
    })().catch((error: unknown) => response.destroy(new Error('Synthetic platform failed', { cause: error })))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing server address')
  const release = (value: Record<string, unknown>): void => { for (const resolve of held.splice(0)) resolve(value) }
  cleanup.push(async () => {
    release({ status: 'expired' })
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() =>{  resolve() }))
  })
  return {
    origin: `http://127.0.0.1:${address.port}`, requests, sent,
    status(value: Record<string, unknown>) { status = value },
    hold() { hold = true },
    pending: () => held.length,
    release,
    updates(value: unknown[]) { updates = value },
  }
}

async function mount(adapter = new MockAdapter([]), config = {}) {
  const harness = await openHarness(adapter, undefined, config)
  cleanup.push(() => harness.close())
  return harness
}

describe('Weixin authorization through Loader and platform HTTP', () => {
  it('renders a real QR image, accepts verification and saves only the Bot credential before an explicit start', async () => {
    const peer = await platform()
    const adapter = new MockAdapter([textResponse('authorized reply')])
    const h = await mount(adapter)
    const node = nodeFixture(h.root, 'qr-bot', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    expect(await h.ctx.atlasChannels.startAuthorization(node.id)).toMatchObject({ ok: true })
    const qr = h.ctx.atlasChannels.catalog().authorizations[0]
    expect(qr?.qrCodeUrl).toBe('https://weixin.qq.com/synthetic-qr-content')
    expect(qr?.qrCodeDataUrl).toMatch(/^data:image\/png;base64,iVBOR/)
    expect(peer.requests[0]).toMatchObject({ method: 'POST', path: '/ilink/bot/get_bot_qrcode?bot_type=3', body: '{"local_token_list":[]}' })
    expect(peer.requests[0]?.headers).toMatchObject({ authorizationtype: 'ilink_bot_token', 'ilink-app-id': 'bot' })
    expect(peer.requests[0]?.headers.authorization).toBeUndefined()
    peer.status({ status: 'scaned' })
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().authorizations[0]?.status).toBe('scanned') })
    peer.status({ status: 'need_verifycode' })
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().authorizations[0]?.status).toBe('waiting-code') })
    peer.status({ status: 'confirmed', bot_token: 'synthetic-authorized-token', ilink_bot_id: 'synthetic-bot-id', baseurl: peer.origin })
    expect(await h.ctx.atlasChannels.submitAuthorizationCode(node.id, '123456')).toMatchObject({ ok: true })
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().authorizations[0]?.status).toBe('confirmed') })
    expect(peer.requests.some(item => item.path.includes('verify_code=123456'))).toBe(true)
    const confirmed = h.ctx.atlasChannels.catalog()
    expect(confirmed.credentialPresence[node.id]?.bot_token).toBe(true)
    expect(confirmed.nodes[0]?.desired).toBe('stopped')
    expect(confirmed.authorizations[0]?.qrCodeDataUrl).toBe('')
    expect(JSON.stringify(confirmed)).not.toContain('synthetic-authorized-token')
    expect(h.ctx.atlasChannels.exportBackup()).not.toContain('synthetic-qr-content')
    expect(h.ctx.atlasChannels.exportBackup()).not.toContain('synthetic-authorized-token')
    expect(peer.requests.some(item => item.path === '/ilink/bot/getupdates')).toBe(false)
    peer.updates([{ message_id: 'authorized-1', from_user_id: 'user-1', context_token: 'private-context', item_list: [{ type: 1, text_item: { text: 'hello' } }] }])
    await h.ctx.atlasChannels.control(node.id, 'running')
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(peer.requests.find(item => item.path === '/ilink/bot/getupdates')?.headers.authorization).toBe('Bearer synthetic-authorized-token')
    expect(adapter.requests).toHaveLength(1)
    expect(peer.sent).toHaveLength(1)
    await h.close(false)
    cleanup.pop()
    const restarted = await openHarness(new MockAdapter([]), h.root)
    cleanup.push(() => restarted.close())
    expect(restarted.ctx.atlasChannels.catalog().authorizations).toEqual([])
    expect(restarted.ctx.atlasChannels.catalog().credentialPresence[node.id]?.bot_token).toBe(true)
    await vi.waitFor(() => {
      expect(restarted.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'ready', connected: true })
    }, { timeout: 10_000 })
  })

  it.each(['cancel', 'stop', 'delete', 'change', 'unload'] as const)('rejects late authorization after %s', async (action) => {
    const peer = await platform()
    peer.hold()
    const h = await mount()
    const node = nodeFixture(h.root, 'cancel-bot', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'retained-token' }, remove: [] })
    const service = h.ctx.atlasChannels
    await service.startAuthorization(node.id)
    await vi.waitFor(() =>{  expect(peer.pending()).toBe(1) })
    if (action === 'cancel') await service.cancelAuthorization(node.id)
    else if (action === 'stop') await service.control(node.id, 'stopped')
    else if (action === 'delete') await service.deleteNode(node.id)
    else if (action === 'change') {
      const saved = service.catalog().nodes[0]!
      await service.putNode({ node: { ...saved, name: 'changed Bot' }, ifRevision: saved.revision })
    }
    else {
      const fiber = [...h.ctx.loader.entries()].find(entry => entry.options.name === 'channels')?.fiber
      if (!fiber) throw new Error('Missing channels fiber')
      await fiber.dispose()
    }
    peer.release({ status: 'confirmed', bot_token: 'late-token', ilink_bot_id: 'synthetic-bot-id', baseurl: peer.origin })
    if (action !== 'unload' && action !== 'delete') {
      expect(service.catalog().authorizations.every(item => item.status !== 'confirmed')).toBe(true)
      expect((await service.credentialStatus(node.id)).bot_token).toBe(true)
      await service.control(node.id, 'running')
      await vi.waitFor(() =>{  expect(peer.requests.some(item => item.path === '/ilink/bot/getupdates')).toBe(true) })
      expect(peer.requests.find(item => item.path === '/ilink/bot/getupdates')?.headers.authorization).toBe('Bearer retained-token')
    }
    if (action === 'delete') expect(service.catalog().credentialPresence[node.id]).toBeUndefined()
    if (action === 'unload') expect(h.ctx.get('atlasChannels')).toBeUndefined()
  })

  it.each(['cancel', 'delete', 'manual'] as const)('settles a credential write already committing before %s', async (action) => {
    const peer = await platform()
    const h = await mount()
    const node = nodeFixture(h.root, 'committing-bot', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    const originalSet = h.ctx.credentials.set.bind(h.ctx.credentials)
    let release: () => void = () => {}
    let entered: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const started = new Promise<void>((resolve) => { entered = resolve })
    let reference: Parameters<typeof originalSet>[0] | undefined
    const setter = vi.spyOn(h.ctx.credentials, 'set').mockImplementation(async (ref, value) => {
      if (value === 'committing-token') { reference = ref; entered(); await gate }
      return originalSet(ref, value)
    })
    cleanup.push(async () => { release(); setter.mockRestore() })
    peer.status({ status: 'confirmed', bot_token: 'committing-token', ilink_bot_id: 'synthetic-bot-id', baseurl: peer.origin })
    await h.ctx.atlasChannels.startAuthorization(node.id)
    await started
    const mutation = action === 'cancel' ? h.ctx.atlasChannels.cancelAuthorization(node.id)
      : action === 'delete' ? h.ctx.atlasChannels.deleteNode(node.id)
        : h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'manual-token' }, remove: [] })
    release()
    const result = await mutation
    if (!reference) throw new Error('Missing credential write reference')
    if (action === 'cancel') {
      expect(result).toEqual({ ok: true, code: 'authorization-confirmed' })
      expect(h.ctx.atlasChannels.catalog().authorizations[0]?.status).toBe('confirmed')
      expect((await h.ctx.credentials.resolve(reference))?.value).toBe('committing-token')
    }
    else if (action === 'delete') expect(await h.ctx.credentials.resolve(reference)).toBeUndefined()
    else expect((await h.ctx.credentials.resolve(reference))?.value).toBe('manual-token')
    setter.mockRestore()
  })

  it.each([
    [{ status: 'expired' }, 'expired', ''],
    [{ status: 'binded_redirect' }, 'error', 'authorization-existing-binding'],
    [{ status: 'scaned_but_redirect', redirect_host: 'attacker.invalid' }, 'error', 'authorization-redirect-rejected'],
    [{ status: 'confirmed', bot_token: 'untrusted-token', ilink_bot_id: 'synthetic-bot-id', baseurl: 'https://ilinkai.weixin.qq.com' }, 'error', 'authorization-origin-mismatch'],
  ] as const)('reports unsupported or expired platform state without saving a token', async (result, status, error) => {
    const peer = await platform()
    peer.status(result)
    const h = await mount()
    const node = nodeFixture(h.root, 'result-bot', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.startAuthorization(node.id)
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().authorizations[0]).toMatchObject({ status, error }) })
    expect(h.ctx.atlasChannels.catalog().credentialPresence[node.id]?.bot_token).toBe(false)
  })

  it('bounds an unanswered authorization and releases waiting catalog iterators', async () => {
    const peer = await platform()
    const h = await mount(new MockAdapter([]), { authorizationTimeoutMs: 1000 })
    const node = nodeFixture(h.root, 'expiry-bot', peer.origin, { platform: 'weixin_oc' })
    const controller = new AbortController()
    const iterator = h.ctx.atlasChannels.followCatalog(controller.signal)[Symbol.asyncIterator]()
    const initial = await iterator.next()
    if (initial.done) throw new Error('Missing initial catalog')
    expect(initial.value.nodes).toEqual([])
    const changed = iterator.next()
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    const update = await changed
    if (update.done) throw new Error('Missing changed catalog')
    expect(update.value.nodes[0]?.id).toBe(node.id)
    await h.ctx.atlasChannels.startAuthorization(node.id)
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().authorizations[0]?.status).toBe('expired') }, { timeout: 3000 })
    await iterator.next()
    const pending = iterator.next()
    await iterator.return?.()
    expect((await pending).done).toBe(true)
    const aborted = h.ctx.atlasChannels.followCatalog(controller.signal)[Symbol.asyncIterator]()
    await aborted.next()
    const waiting = aborted.next()
    controller.abort()
    expect((await waiting).done).toBe(true)
  })

  it('keeps a paused connection receiving without running or replaying its held messages', async () => {
    const peer = await platform()
    const adapter = new MockAdapter([textResponse('fresh reply')])
    const h = await mount(adapter)
    const node = nodeFixture(h.root, 'paused-bot', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'paused')
    peer.updates([{ message_id: 'held', from_user_id: 'user-1', context_token: 'private-context', item_list: [{ type: 1, text_item: { text: 'held text' } }] }])
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().deliveries[0]).toMatchObject({ status: 'desktop', error: 'reply-paused' }) })
    expect(h.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'ready', connected: true })
    expect(adapter.requests).toHaveLength(0)
    expect(peer.sent).toHaveLength(0)
    await h.ctx.atlasChannels.control(node.id, 'running')
    peer.updates([{ message_id: 'fresh', from_user_id: 'user-1', context_token: 'private-context', item_list: [{ type: 1, text_item: { text: 'fresh text' } }] }])
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().deliveries[1]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(adapter.requests).toHaveLength(1)
    expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('held text')
    expect(peer.sent).toHaveLength(1)
  })
})
