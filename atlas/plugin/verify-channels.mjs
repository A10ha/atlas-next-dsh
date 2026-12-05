import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import WebSocket, { WebSocketServer } from '../../apps/web/node_modules/ws/wrapper.mjs'

const bundle = '@atlas-next/dsh-atlas'
const abpToken = 'atlas-fixture-abp-token'
const disabledWeixinToken = 'disabled-weixin-fixture'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64')
const imageKey = Buffer.alloc(16, 14)

async function eventually(read, predicate, message) {
  const cutoff = Date.now() + 30000
  while (Date.now() < cutoff) {
    const value = await read()
    if (predicate(value)) return value
    await delay(60)
  }
  throw new Error(message)
}

function queuedForOwner(page, deliveryId) {
  const messages = []
  for (const { event } of page.records.toSorted((left, right) => left.event.seq - right.event.seq)) {
    if (event.type !== 'agent/inbox/spliced' || event.data.target !== 'next-turn') continue
    const { start, removedCount = 0, inserted } = event.data
    messages.splice(start, removedCount, ...inserted)
  }
  return messages.find(message => message.source.kind === 'atlas-channel' && message.source.deliveryId === deliveryId)
}

async function connectAbp(origin, status, token) {
  const socket = new WebSocket(origin.replace('http:', 'ws:') + status.abpPath, {
    headers: { authorization: `Bearer ${token}` }, handshakeTimeout: 10000,
  })
  const frames = []
  socket.on('message', data => { frames.push(JSON.parse(data.toString())) })
  await once(socket, 'open')
  return { socket, frames }
}

function exchange({ socket, frames }, node) {
  const send = (type, trace, payload, { id = trace, sender = 'atlas-owner' } = {}) => {
    socket.send(JSON.stringify({
      version: 'abp/1.0', type, message_id: id, trace_id: trace, timestamp: new Date().toISOString(),
      source: 'atlas.fixture', target: node.id, payload, requires_ack: true,
      session: { session_id: 'atlas-room', platform: node.platform, platform_instance_id: node.id, conversation_mode: 'private', user_id: sender },
    }))
  }
  const input = (trace, text, options = {}) => send('event.message', trace, {
    message: { text }, sender: { user_id: options.sender ?? 'atlas-owner' },
  }, options)
  const receive = (type, trace) => eventually(() => frames.find(frame => frame.type === type && frame.trace_id === trace),
    Boolean, `ABP fixture did not receive ${type} for ${trace}`)
  return { send, input, receive }
}

function wecomRequest(secret, receiver, value) {
  const text = Buffer.from(JSON.stringify(value))
  const header = Buffer.alloc(20)
  header.writeUInt32BE(text.length, 16)
  const frame = Buffer.concat([header, text, Buffer.from(receiver)])
  const pad = 32 - frame.length % 32
  const cipher = createCipheriv('aes-256-cbc', secret, secret.subarray(0, 16)).setAutoPadding(false)
  return Buffer.concat([cipher.update(Buffer.concat([frame, Buffer.alloc(pad, pad)])), cipher.final()]).toString('base64')
}

function wecomResponse(secret, receiver, encoded) {
  const decipher = createDecipheriv('aes-256-cbc', secret, secret.subarray(0, 16)).setAutoPadding(false)
  const frame = Buffer.concat([decipher.update(Buffer.from(encoded, 'base64')), decipher.final()])
  const end = 20 + frame.readUInt32BE(16)
  assert.equal(frame.subarray(end, frame.length - frame.at(-1)).toString(), receiver)
  return JSON.parse(frame.subarray(20, end).toString())
}

/** 用真实签名和回执验证三个本地平台替身。 */
async function verifyNativePlatforms({ base, origin, change, catalog, delivery, gateway, qqReplies }) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const qqWebhook = { ...base, transport: 'native', id: 'fixture-qq-webhook', name: 'QQ webhook fixture',
    platform: 'qq_official_webhook', publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex') }
  const qqSocket = { ...base, transport: 'native', id: 'fixture-qq-socket', name: 'QQ socket fixture', platform: 'qq_official' }
  const receiver = 'atlas-fixture-receiver'
  const wecom = { ...base, transport: 'native', id: 'fixture-wecom', name: 'WeCom fixture', platform: 'wecom_ai_bot', receiveId: receiver }
  const secret = randomBytes(32)
  const key = secret.toString('base64').replace(/=$/u, '')
  const token = 'atlas-fixture-wecom-token'
  for (const [node, values] of [[qqWebhook, { secret: 'atlas-fixture-qq-secret' }], [qqSocket, { secret: 'atlas-fixture-qq-secret' }],
    [wecom, { token, aes_key: key }]]) {
    await change('putNode', { request: { node, ifRevision: null } })
    await change('putCredentials', { request: { nodeId: node.id, values, remove: [] } })
    await change('control', { id: node.id, desired: 'running' })
  }
  const webhookBody = JSON.stringify({
    op: 0, d: { id: 'qq-webhook-first', group_openid: 'fixture-room', author: { id: 'atlas-owner' }, content: 'ATLAS_QQ_WEBHOOK' },
  })
  const status = (await catalog()).statuses.find(item => item.id === qqWebhook.id)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = sign(null, Buffer.from(timestamp + webhookBody), privateKey).toString('hex')
  const post = (signature) => fetch(origin + status.callbackPath, {
    method: 'POST', body: webhookBody,
    headers: { 'content-type': 'application/json', 'x-signature-timestamp': timestamp, 'x-signature-ed25519': signature },
  })
  assert.equal((await post('0'.repeat(128))).status, 401)
  assert.equal((await post(signature)).status, 200)
  assert.equal((await delivery(qqWebhook.id, 'qq-webhook-first')).status, 'delivered')

  await eventually(catalog, state => state.statuses.some(item => item.id === qqSocket.id && item.state === 'ready'), 'QQ gateway did not become ready')
  assert.equal(gateway.clients.size, 1)
  for (const socket of gateway.clients) socket.send(JSON.stringify({
    op: 0, t: 'C2C_MESSAGE_CREATE', s: 2, d: { id: 'qq-socket-first', author: { user_openid: 'atlas-owner' }, content: 'ATLAS_QQ_SOCKET' },
  }))
  assert.equal((await delivery(qqSocket.id, 'qq-socket-first')).status, 'delivered')
  assert.equal(qqReplies.length, 2)
  assert.ok(qqReplies.every(row => row.body.content === 'Controlled Atlas Bot response'))

  const wecomStatus = (await catalog()).statuses.find(item => item.id === wecom.id)
  const callback = async payload => {
    const nonce = 'atlas-verification'
    const encrypted = wecomRequest(secret, receiver, payload)
    const signature = createHash('sha1').update([token, timestamp, nonce, encrypted].sort().join('')).digest('hex')
    const query = new URLSearchParams({ timestamp, nonce, msg_signature: signature })
    const response = await fetch(`${origin}${wecomStatus.callbackPath}?${query}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ encrypt: encrypted }),
    })
    assert.equal(response.status, 200)
    const { encrypt } = await response.json()
    return wecomResponse(secret, receiver, encrypt)
  }
  const initial = await callback({ msgid: 'wecom-first', userid: 'atlas-owner', conversation_id: 'corp-room', msgtype: 'text', text: { content: 'ATLAS_WECOM' } })
  await eventually(catalog, state => state.deliveries.some(row => row.incoming.messageId === 'wecom-first' && row.status === 'delivering'),
    'WeCom did not prepare a callback response')
  const final = await callback({ msgtype: 'stream', stream: { id: initial.stream.id } })
  assert.deepEqual(final.stream, { id: initial.stream.id, finish: true, content: 'Controlled Atlas Bot response' })
  assert.equal((await delivery(wecom.id, 'wecom-first')).status, 'delivered')
  for (const node of [qqWebhook, qqSocket, wecom]) await change('control', { id: node.id, desired: 'stopped' })
  await eventually(() => gateway.clients.size, size => size === 0, 'QQ gateway connection was not released')
}

/** 在已安装的原版 Web profile 检查 Bot、ABP 和域数据生命周期。 */
export async function verifyChannels({ browser, start, stop, crash, cli, request, call, tarball, runDirectory, redact, acknowledgePreview }) {
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  await start()
  await stop()
  install()
  const updates = []
  const receipts = []
  const qqReplies = []
  const failure = []
  let polls = 0
  let disabledPolls = 0
  let weixinConfirmed = false
  let uploadKey
  let upload
  const encryptImage = createCipheriv('aes-128-ecb', imageKey, null)
  const encryptedImage = Buffer.concat([encryptImage.update(image), encryptImage.final()])
  const platform = createServer((request, response) => { void (async () => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    response.setHeader('content-type', 'application/json')
    if (request.url?.endsWith('/messages')) {
      qqReplies.push({ path: request.url, body: JSON.parse(Buffer.concat(chunks).toString()) })
      response.end(JSON.stringify({ id: `qq-receipt-${qqReplies.length}` }))
      return
    }
    const pathname = new URL(request.url, 'http://localhost').pathname
    switch (pathname) {
      case '/c2c/download':
        response.setHeader('content-type', 'application/octet-stream')
        response.end(encryptedImage)
        break
      case '/ilink/bot/getuploadurl':
        uploadKey = Buffer.from(JSON.parse(Buffer.concat(chunks).toString()).aeskey, 'hex')
        response.end('{"ret":0,"upload_param":"atlas-fixture-upload"}')
        break
      case '/c2c/upload':
        upload = Buffer.concat(chunks)
        response.setHeader('x-encrypted-param', 'atlas-fixture-upload-receipt')
        response.end()
        break
      case '/app/getAppAccessToken':
        response.end('{"access_token":"atlas-fixture-qq-access","expires_in":3600}')
        break
      case '/gateway/bot':
        response.end(JSON.stringify({ url: `ws://127.0.0.1:${platform.address().port}/gateway` }))
        break
      case '/ilink/bot/getupdates':
        if (request.headers.authorization === `Bearer ${disabledWeixinToken}`) {
          disabledPolls++
          response.end('{"ret":0,"msgs":[]}')
        } else {
          response.end(JSON.stringify({ ret: 0, msgs: updates.splice(0), get_updates_buf: String(++polls) }))
        }
        break
      case '/ilink/bot/sendmessage':
        receipts.push(JSON.parse(Buffer.concat(chunks).toString()))
        response.end('{"ret":0}')
        break
      case '/ilink/bot/getconfig':
        response.end('{"ret":0}')
        break
      case '/ilink/bot/get_bot_qrcode':
        response.end('{"qrcode":"atlas-fixture-qr","qrcode_img_content":"https://example.invalid/atlas-fixture-qr"}')
        break
      case '/ilink/bot/get_qrcode_status':
        response.end(JSON.stringify(weixinConfirmed ?
          { status: 'confirmed', bot_token: 'atlas-fixture-weixin-token', ilink_bot_id: 'atlas-weixin-fixture' } : { status: 'wait' }))
        break
      default:
        response.writeHead(404).end()
    }
  })().catch(error => { failure.push(String(error)); response.writeHead(500).end() }) })
  platform.listen(0, '127.0.0.1')
  await once(platform, 'listening')
  const gateway = new WebSocketServer({ server: platform, path: '/gateway' })
  gateway.on('connection', socket => {
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 250 } }))
    socket.on('message', bytes => {
      const message = JSON.parse(bytes.toString())
      if (message.op === 2) socket.send(JSON.stringify({ op: 0, t: 'READY', s: 1, d: { session_id: 'atlas-fixture-qq' } }))
      if (message.op === 1) socket.send(JSON.stringify({ op: 11 }))
    })
  })
  const loopback = `http://127.0.0.1:${platform.address().port}`
  const patch = join(runDirectory, 'channels.overlay.yml')
  const eventsPath = join(runDirectory, 'channels.jsonl')
  const blockResume = join(runDirectory, 'block-bot-resume')
  const blockQueueFlush = join(runDirectory, 'block-bot-queue-settlement')
  await writeFile(eventsPath, '', { flag: 'wx' })
  const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/channels-probe.mjs', import.meta.url))
  await writeFile(patch, JSON.stringify([{ insert: [{ id: 'atlas-channels-probe', name: fixture,
    config: { events: eventsPath, blockResume, blockQueueFlush } }] }, {
    id: 'atlas-channels', config: { pathPrefix: '/atlas/channels', maxBodyBytes: 1048576, replayWindowMs: 300000,
      requestTimeoutMs: 30000, approvalTimeoutMs: 30000, retryMinMs: 100, retryMaxMs: 3000, heartbeatMs: 2000,
      maxHistory: 500, authorizationTimeoutMs: 30000, authorizationPollIntervalMs: 50, mediaCdnOrigin: loopback, mediaMaxBytes: 8388608 },
  }]), { flag: 'wx' })
  const events = async () => (await readFile(eventsPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  let host
  let socket
  const rpc = (method, args) => call(host, `atlasChannels/${method}`, args)
  const change = async (method, args) => assert.equal((await rpc(method, args)).ok, true, method)
  const catalog = () => rpc('catalog')
  const delivery = (id, messageId) => eventually(catalog, state => state.deliveries.some(item => item.nodeId === id &&
    item.incoming.messageId === messageId && ['delivered', 'desktop', 'failed', 'unknown'].includes(item.status)),
  `Delivery did not settle for ${messageId}`).then(state => state.deliveries.find(item => item.nodeId === id && item.incoming.messageId === messageId))
  const base = {
    enabled: true, autostart: false, desired: 'stopped', transport: 'abp', cwd: join(runDirectory, 'workspace'),
    agentPreset: 'atlas-role-standard', permissionPreset: 'workspace-write', provider: 'atlas-bot-fixture',
    model: 'controlled-bot', persona: 'Use the synthetic Atlas Bot fixture.', toolAllow: null,
    apiOrigin: loopback, tokenOrigin: loopback, appId: 'synthetic-app', publicKey: '', receiveId: '', maxInflight: 3, revision: 0,
  }
  const abp = { ...base, id: 'fixture-abp', name: 'Atlas ABP fixture', platform: 'qq_official_webhook' }
  const weixin = { ...base, id: 'fixture-weixin', name: 'Atlas Weixin fixture', platform: 'weixin_oc', transport: 'native' }
  const weixinInput = (id, text) => updates.push({ message_id: id, from_user_id: 'weixin-owner', message_type: 1,
    context_token: 'weixin-fixture-context', item_list: [{ type: 1, text_item: { text } }] })
  try {
    host = await start(patch)
    assert.deepEqual((await catalog()).nodes, [])
    assert.equal((await request(host, 'atlasChannels/catalog', {}, false)).status, 401)
    for (const node of [abp, weixin]) await change('putNode', { request: { node, ifRevision: null } })
    await change('putCredentials', { request: { nodeId: abp.id, values: { abp_token: abpToken }, remove: [] } })
    await change('startAuthorization', { id: weixin.id })
    const qr = (await catalog()).authorizations.find(row => row.nodeId === weixin.id)
    assert.match(qr.qrCodeDataUrl, /^data:image\/png;base64,/u)
    weixinConfirmed = true
    await eventually(catalog, state => state.credentialPresence[weixin.id]?.bot_token === true, 'Weixin fixture authorization did not succeed')
    assert.ok(!JSON.stringify(await catalog()).includes(abpToken))
    await change('control', { id: abp.id, desired: 'running' })
    const status = (await catalog()).statuses.find(value => value.id === abp.id)
    await assert.rejects(connectAbp(host.origin, status, 'wrong'), /401/u)
    let connection = await connectAbp(host.origin, status, abpToken)
    socket = connection.socket
    let bot = exchange(connection, abp)
    bot.send('hello', 'initial-hello', {})
    await bot.receive('hello_ack', 'initial-hello')
    bot.input('abp-first', 'ATLAS_FIRST_DELIVERY')
    await bot.receive('ack', 'abp-first')
    const firstFrame = await bot.receive('result.final', 'abp-first').catch(async error => {
      const delivery = (await catalog()).deliveries.find(item => item.incoming.messageId === 'abp-first')
      throw new Error(`ABP first delivery: ${delivery?.status ?? 'missing'} ${delivery?.error ?? ''}\n${host.diagnostics()}`, { cause: error })
    })
    assert.equal(firstFrame.payload.reply_parts[0].text, 'Controlled Atlas Bot response')
    assert.equal((await catalog()).deliveries.find(item => item.incoming.messageId === 'abp-first')?.status, 'delivering')
    bot.send('ack', 'abp-first', { accepted: true, receipt: 'confirmed-platform-receipt' })
    const first = await delivery(abp.id, 'abp-first')
    assert.equal(first.status, 'delivered', JSON.stringify(first))
    assert.match(first.receipt, /confirmed-platform-receipt/u)
    bot.input('abp-duplicate', 'ATLAS_FIRST_DELIVERY', { id: 'abp-first' })
    await bot.receive('ack', 'abp-duplicate')
    assert.equal((await catalog()).deliveries.filter(item => item.incoming.messageId === 'abp-first').length, 1)

    bot.input('abp-approval', 'ATLAS_BOT_APPROVAL')
    const prompt = await bot.receive('result.final', 'abp-approval')
    const approvalId = /确认 ([\da-f-]{36})/u.exec(JSON.stringify(prompt))?.[1]
    assert.ok(approvalId)
    bot.send('ack', 'abp-approval', { accepted: true, receipt: 'approved-prompt-delivery' })
    bot.input('wrong-sender', `确认 ${approvalId}`, { sender: 'atlas-other' })
    await bot.receive('ack', 'wrong-sender')
    assert.equal((await events()).filter(row => row.event === 'approval').length, 0)
    bot.input('abp-confirmation', `确认 ${approvalId}`)
    const approved = await bot.receive('result.final', 'abp-confirmation')
    assert.equal(approved.payload.reply_parts[0].text, 'Controlled Atlas Bot response')
    bot.send('ack', 'abp-confirmation', { accepted: true, receipt: 'confirmed-approval-result' })
    await eventually(events, rows => rows.some(row => row.event === 'approval' && row.outcome === 'allowed-once'), 'Bot approval did not settle')
    await delivery(abp.id, 'abp-approval')

    bot.input('abp-reject', 'ATLAS_BOT_APPROVAL_REJECT')
    const rejectionPrompt = await bot.receive('result.final', 'abp-reject')
    const rejectionId = /拒绝 ([\da-f-]{36})/u.exec(JSON.stringify(rejectionPrompt))?.[1]
    assert.ok(rejectionId)
    bot.send('ack', 'abp-reject', { accepted: true, receipt: 'rejection-prompt-delivery' })
    bot.input('abp-rejection-reply', `拒绝 ${rejectionId}`)
    await bot.receive('result.final', 'abp-rejection-reply')
    bot.send('ack', 'abp-rejection-reply', { accepted: true, receipt: 'rejection-result-delivery' })
    await eventually(events, rows => rows.some(row => row.event === 'approval' && row.outcome === 'rejected'), 'Bot rejection did not settle')
    assert.equal((await events()).filter(row => row.event === 'approval' && row.outcome === 'allowed-once').length, 1)
    assert.equal((await delivery(abp.id, 'abp-reject')).status, 'delivered')

    weixinInput('weixin-first', 'ATLAS_WEIXIN_DELIVERY')
    await change('control', { id: weixin.id, desired: 'running' })
    const delivered = await delivery(weixin.id, 'weixin-first')
    assert.equal(delivered.status, 'delivered', JSON.stringify(delivered))
    assert.equal(receipts[0]?.msg?.item_list[0]?.text_item?.text, 'Controlled Atlas Bot response')
    updates.push({ message_id: 'weixin-image', from_user_id: 'weixin-owner', message_type: 1,
      context_token: 'weixin-fixture-context',
      item_list: [{ type: 2, image_item: { aeskey: imageKey.toString('hex'), media: { encrypt_query_param: 'atlas-fixture-image' } } }] })
    const picture = await delivery(weixin.id, 'weixin-image')
    assert.equal(picture.status, 'delivered', JSON.stringify(picture))
    assert.equal(picture.incoming.images.length, 1)
    assert.ok(picture.replyParts.some(part => part.type === 'image' && part.status === 'delivered'))
    assert.ok((await events()).some(row => row.event === 'model' && row.image))
    const decryptImage = createDecipheriv('aes-128-ecb', uploadKey, null)
    assert.deepEqual(Buffer.concat([decryptImage.update(upload), decryptImage.final()]), image)
    const accepted = receipts.length
    await change('control', { id: weixin.id, desired: 'paused' })
    weixinInput('weixin-paused', 'ATLAS_PAUSED_DELIVERY')
    assert.equal((await delivery(weixin.id, 'weixin-paused')).status, 'desktop')
    assert.equal(receipts.length, accepted)

    await verifyNativePlatforms({ base, origin: host.origin, change, catalog, delivery, gateway, qqReplies })
    console.log('Bot transports passed ABP, Weixin, QQ Gateway and signed callbacks.')

    const activeBinding = (await catalog()).bindings.find(row => row.sourceNodeId === abp.id && row.conversation === 'atlas-room')
    assert.ok(activeBinding)
    const nativeDirectory = await call(host, 'session/list', { _request: {} })
    assert.ok(nativeDirectory.items.some(row => row.sessionId === activeBinding.sessionId), 'Bot binding missing from the native Session list')
    const { sessionId: ordinary } = await call(host, 'session/create', { request: { cwd: base.cwd } })
    await call(host, 'session/selectModel', { request: { sessionId: ordinary, provider: base.provider, model: base.model } })
    const query = 'ATLAS_FIRST_DELIVERY'
    await call(host, 'session/prompt', { request: {
      requestId: 'atlas-bot-search-ordinary', sessionId: ordinary, mode: 'queue', content: [{ type: 'text', text: query }],
    } })
    const acrossHistory = await eventually(() => call(host, 'atlasHistory/searchMessages', {
      request: { query, kind: 'all', role: 'user' },
    }), result => result.items.some(item => item.sessionId === ordinary), 'The non-Bot history was not indexed')
    const botHit = acrossHistory.items.find(item => item.sessionId === first.sessionId)
    assert.ok(botHit)
    const textEvents = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId: first.sessionId }, maxMessages: 100 } })
    const original = textEvents.records.find(({ event }) => event.seq === botHit.seq)?.event
    assert.equal(original?.type, 'user/message')
    assert.equal(original.data.source.kind, 'atlas-channel')
    const pictureBinding = (await catalog()).bindings.find(row => row.sessionId === picture.sessionId && row.sourceNodeId === weixin.id)
    assert.ok(pictureBinding)
    await acknowledgePreview(host)
    const sidebarRow = (page, id) => page.locator(`[data-sidebar-list-area] [data-row-key="session:${id}"]`)
    const sidebarMode = async (page, mode) => {
      await page.getByRole('button', { name: 'View options', exact: true }).click()
      await page.getByText(mode, { exact: true }).click()
    }
    const openBrowser = async () => {
      const page = await browser.newPage({ locale: 'en-US' })
      await page.addLocatorHandler(page.getByRole('dialog', { name: 'Preview Notice', exact: true }), dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
      await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog =>
        dialog.getByRole('button', { name: 'Close', exact: true }).evaluateAll(buttons => { buttons[0]?.click() }))
      return page
    }
    const openBotPanel = async page => {
      const navigation = page.getByRole('navigation', { name: 'Global panels', exact: true })
      await navigation.waitFor()
      const panel = page.getByRole('button', { name: 'Bot', exact: true })
      if (!(await panel.count())) await navigation.getByRole('button', { name: 'More', exact: true }).click()
      await panel.click({ timeout: 20000 })
      return panel
    }
    const page = await openBrowser()
    const transcript = (page, id) => page.locator(`[data-conversation-content][data-conversation-session="${id}"]`)
    const inputRows = (page, id) => transcript(page, id).locator('[data-chat-flow-kind="user"]')
    const errors = []
    let stockConnectionReadinessWarnings = 0
    let botChatKey
    page.on('pageerror', error => { errors.push(redact(error.message)) })
    page.on('console', message => {
      const type = message.type()
      const line = message.text()
      if (type === 'warning' && line === '[connection] generation is still not ready after 3000ms') {
        // 原版记录慢启动；下方仍须等真实搜索、图片和原生导航完成。
        stockConnectionReadinessWarnings += 1
      } else if (type === 'error' || type === 'warning') errors.push(redact(line))
    })
    try {
      await page.goto(host.launchUrl)
      const search = page.getByRole('dialog', { name: 'Search chat history', exact: true })
      const matches = search.locator('[data-message-session]')
      const scope = search.getByRole('combobox', { name: 'Search scope', exact: true })
      await page.getByRole('button', { name: 'Search chat history', exact: true }).first().click()
      await search.getByRole('textbox', { name: 'Search message content', exact: true }).fill(query)
      const botRow = search.locator(`[data-message-session="${first.sessionId}"][data-message-seq="${botHit.seq}"]`)
      const ordinaryRow = search.locator(`[data-message-session="${ordinary}"]`)
      await ordinaryRow.waitFor({ timeout: 15000 })
      assert.equal(await ordinaryRow.getByText('Bot', { exact: true }).count(), 0)
      await botRow.getByText('Bot', { exact: true }).waitFor({ timeout: 15000 })
      await scope.click()
      await page.getByRole('option', { name: 'Bot conversations', exact: true }).click()
      await scope.getByText('Bot conversations', { exact: true }).waitFor({ timeout: 15000 })
      await botRow.waitFor({ timeout: 15000 })
      assert.equal(await matches.count(), 1)
      assert.equal(await ordinaryRow.count(), 0)
      await botRow.click()
      await search.waitFor({ state: 'hidden', timeout: 15000 })
      const focusedBot = transcript(page, first.sessionId).locator(`[data-atlas-message-highlight="${botHit.seq}"]`)
      await focusedBot.getByText('Bot', { exact: true }).waitFor({ timeout: 15000 })
      await focusedBot.locator('[data-message-bubble]').getByText(query, { exact: true }).waitFor({ timeout: 15000 })
      botChatKey = await focusedBot.getAttribute('data-chat-node-key')
      assert.ok(botChatKey)
      console.log('Chromium opened and highlighted the persisted Bot history match.')
      const panel = await openBotPanel(page)
      const bots = page.locator('[data-atlas-bots]')
      await bots.locator('[data-bot-id="fixture-abp"]').getByText(abp.name, { exact: true }).waitFor({ timeout: 15000 })
      await bots.locator('[data-bot-id="fixture-weixin"]').getByText(weixin.name, { exact: true }).waitFor({ timeout: 15000 })
      await eventually(() => bots.locator('img').evaluateAll(images => images.length >= 2 && images.every(img => img.naturalWidth > 0)),
        Boolean, 'Stock DSH did not load the packaged Bot images')
      await bots.locator('[data-bot-id="fixture-abp"]').click()
      await bots.getByRole('tab', { name: 'Conversations', exact: true }).click()
      await bots.getByRole('button', { name: 'Search chat history', exact: true }).click()
      await scope.getByText(abp.name, { exact: true }).waitFor()
      await search.getByRole('textbox', { name: 'Search message content', exact: true }).fill(query)
      await botRow.waitFor({ timeout: 15000 })
      await search.getByRole('button', { name: 'Close', exact: true }).click()
      await bots.getByRole('button', { name: 'Open conversation · atlas-room', exact: true }).click()
      await page.getByText('Controlled Atlas Bot response', { exact: true }).first().waitFor({ timeout: 15000 })
      await panel.click()
      await bots.locator('[data-bot-id="fixture-weixin"]').click()
      await bots.getByRole('tab', { name: 'Conversations', exact: true }).click()
      await bots.getByRole('button', { name: `Open conversation · ${pictureBinding.conversation}`, exact: true }).click()
      const pictureRow = inputRows(page, picture.sessionId).filter({ has: page.locator('[data-message-attachments]') })
      await pictureRow.getByText('Bot', { exact: true }).waitFor({ timeout: 15000 })
      const nativeImage = pictureRow.locator('[data-message-attachments] img')
      await nativeImage.waitFor({ timeout: 15000 })
      await eventually(() => nativeImage.evaluate(image => image.complete && image.naturalWidth > 0), Boolean,
        'Incoming Bot image did not load in native chat')
      await sidebarMode(page, 'In one list')
      await sidebarRow(page, ordinary).waitFor({ timeout: 15000 })
      assert.equal(await sidebarRow(page, first.sessionId).count(), 0)
      await sidebarRow(page, ordinary).click()
      const ordinaryInput = inputRows(page, ordinary).filter({ hasText: query })
      await ordinaryInput.getByText(query, { exact: true }).waitFor({ timeout: 15000 })
      assert.equal(await ordinaryInput.getByText('Bot', { exact: true }).count(), 0)
      await sidebarMode(page, 'Workspace Tree')
      await sidebarRow(page, ordinary).waitFor({ timeout: 15000 })
      assert.equal(await sidebarRow(page, first.sessionId).count(), 0)
      assert.deepEqual(errors, [])
      if (stockConnectionReadinessWarnings > 0) console.log(`Stock connection readiness warnings: ${stockConnectionReadinessWarnings}`)
    } catch (error) {
      throw new Error(redact(`${JSON.stringify(errors)}\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
    } finally { await page.close() }

    const ownedRequest = (id, text) => call(host, 'session/prompt', { request: {
      requestId: id, sessionId: activeBinding.sessionId, mode: 'queue', content: [{ type: 'text', text }],
    } })
    await change('takeover', { key: activeBinding.key, mode: 'desktop' })
    const requestCount = (await events()).length
    const manualTrace = 'abp-during-takeover'
    bot.input(manualTrace, 'ATLAS_HELD_FOR_OWNER')
    await bot.receive('ack', manualTrace)
    const held = await delivery(abp.id, manualTrace)
    assert.equal(held.status, 'desktop')
    assert.equal(held.sessionId, activeBinding.sessionId)
    assert.equal((await events()).length, requestCount)
    await ownedRequest('atlas-bot-search-takeover', 'ATLAS_OWNER_HANDLING')
    await eventually(events, rows => rows.length > requestCount, 'The owner did not start a native turn')
    const historyPage = () => call(host, 'session/events', { request: { address: { kind: 'session', sessionId: activeBinding.sessionId }, maxMessages: 100 } })
    await eventually(historyPage, page => page.records.some(row => row.event?.type === 'user/message' &&
      JSON.stringify(row.event.data).includes('ATLAS_HELD_FOR_OWNER')), 'The native turn did not consume the held Bot message')
    assert.ok(!connection.frames.some(frame => frame.trace_id === manualTrace && frame.type === 'result.final'))
    await change('takeover', { key: activeBinding.key, mode: 'bot' })

    const stored = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId: first.sessionId }, maxMessages: 100 } })
    assert.match(JSON.stringify(stored), /ATLAS_FIRST_DELIVERY/u)
    await change('takeover', { key: activeBinding.key, mode: 'desktop' })
    const heldBeforeRestart = 'abp-awaiting-owner-on-restart'
    bot.input(heldBeforeRestart, 'ATLAS_HELD_BEFORE_RESTART')
    await bot.receive('ack', heldBeforeRestart)
    const heldAtRestart = await delivery(abp.id, heldBeforeRestart)
    assert.equal(heldAtRestart.status, 'desktop')
    assert.ok(queuedForOwner(await historyPage(), heldAtRestart.id))
    const discardedTrace = 'abp-discard-before-restart'
    const discardedText = 'ATLAS_OWNER_DISCARDED_BEFORE_RESTART'
    bot.input(discardedTrace, discardedText)
    await bot.receive('ack', discardedTrace)
    const discarded = await delivery(abp.id, discardedTrace)
    const removedItem = queuedForOwner(await historyPage(), discarded.id)
    assert.ok(removedItem)
    await call(host, 'session/updateQueue', { request: { sessionId: activeBinding.sessionId, itemId: removedItem.id, action: { kind: 'remove' } } })
    assert.equal(queuedForOwner(await historyPage(), discarded.id), undefined)
    const modelCallsBeforeRestart = (await events()).filter(event => event.event === 'model').length
    const disabledWeixin = { ...weixin, id: 'fixture-disabled-weixin', name: 'Disabled Weixin fixture', enabled: false, desired: 'running' }
    await change('putNode', { request: { node: disabledWeixin, ifRevision: null } })
    await change('putCredentials', { request: { nodeId: disabledWeixin.id, values: { bot_token: disabledWeixinToken }, remove: [] } })
    const disconnect = once(socket, 'close', { signal: AbortSignal.timeout(15000) })
    await stop()
    await disconnect
    host = await start(patch)
    const cold = await catalog()
    assert.ok(cold.deliveries.some(row => row.id === first.id && row.status === 'delivered'))
    assert.ok(cold.deliveries.some(row => row.id === heldAtRestart.id && row.status === 'desktop'))
    assert.equal(cold.nodes.find(node => node.id === weixin.id)?.desired, 'paused')
    assert.equal(cold.nodes.find(node => node.id === disabledWeixin.id)?.enabled, false)
    assert.equal(cold.nodes.find(node => node.id === disabledWeixin.id)?.desired, 'running')
    assert.equal(cold.statuses.find(row => row.id === disabledWeixin.id)?.state, 'stopped')
    assert.equal(cold.statuses.find(row => row.id === disabledWeixin.id)?.connected, false)
    assert.equal(disabledPolls, 0)
    weixinInput('weixin-paused-after-restart', 'ATLAS_PAUSED_AFTER_RESTART')
    const pausedAfterRestart = await delivery(weixin.id, 'weixin-paused-after-restart')
    assert.equal(pausedAfterRestart.sessionId, picture.sessionId)
    assert.equal(pausedAfterRestart.status, 'desktop')
    assert.equal(pausedAfterRestart.error, 'reply-paused')
    assert.equal(receipts.length, accepted)
    assert.equal((await events()).filter(event => event.event === 'model').length, modelCallsBeforeRestart)
    const controlPage = await openBrowser()
    let pollsAtStop
    try {
      await controlPage.goto(host.launchUrl)
      await openBotPanel(controlPage)
      const detail = controlPage.locator(`[data-bot-detail="${weixin.id}"]`)
      await controlPage.locator(`[data-bot-id="${weixin.id}"]`).click()
      await detail.locator('[data-state="paused"]').waitFor()
      await detail.getByRole('button', { name: 'Resume replies', exact: true }).click()
      await detail.locator('[data-state="ready"]').waitFor()
      await detail.getByRole('button', { name: 'Pause replies', exact: true }).waitFor()
      weixinInput('weixin-reply-after-resume', 'ATLAS_WEIXIN_RESUMED_AFTER_RESTART')
      const resumedWeixin = await delivery(weixin.id, 'weixin-reply-after-resume')
      assert.equal(resumedWeixin.status, 'delivered')
      assert.equal(resumedWeixin.sessionId, picture.sessionId)
      assert.equal(receipts.length, accepted + 1)
      await detail.getByRole('button', { name: 'Stop connection', exact: true }).click()
      await detail.locator('[data-state="stopped"]').waitFor()
      await detail.getByRole('button', { name: 'Start', exact: true }).waitFor()
      assert.equal(await detail.getByRole('button', { name: 'Stop connection', exact: true }).count(), 0)
      pollsAtStop = polls
    } catch (error) {
      throw new Error(redact(`${await controlPage.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
    } finally { await controlPage.close() }
    console.log('Chromium restored paused replies, resumed Weixin on its original Session, and stopped the connection.')
    await ownedRequest('atlas-takeover-after-restart', 'ATLAS_OWNER_HANDLING_AFTER_RESTART')
    const deliveredToOwner = await eventually(historyPage, page => page.records.some(row => row.event.type === 'user/message' &&
      JSON.stringify(row.event.data).includes('ATLAS_HELD_BEFORE_RESTART')), 'The recovered native inbox did not deliver the held message')
    const ownerMessages = deliveredToOwner.records.filter(row => row.event.type === 'user/message').map(row => JSON.stringify(row.event.data))
    assert.equal(ownerMessages.filter(value => value.includes('ATLAS_HELD_BEFORE_RESTART')).length, 1)
    assert.ok(!ownerMessages.some(value => value.includes(discardedText)))

    connection = await connectAbp(host.origin, cold.statuses.find(value => value.id === abp.id), abpToken)
    socket = connection.socket
    bot = exchange(connection, abp)
    bot.send('hello', 'takeover-hello', {})
    await bot.receive('hello_ack', 'takeover-hello')
    const crashTrace = 'abp-awaiting-owner-on-crash'
    const crashText = 'ATLAS_HELD_BEFORE_CRASH'
    const crashRemovedTrace = 'abp-discard-before-crash'
    const crashRemovedText = 'ATLAS_OWNER_DISCARDED_BEFORE_CRASH'
    bot.input(crashRemovedTrace, crashRemovedText)
    await bot.receive('ack', crashRemovedTrace)
    const crashRemoved = await delivery(abp.id, crashRemovedTrace)
    const crashRemovedItem = queuedForOwner(await historyPage(), crashRemoved.id)
    assert.ok(crashRemovedItem)
    await call(host, 'session/updateQueue', { request: { sessionId: activeBinding.sessionId, itemId: crashRemovedItem.id, action: { kind: 'remove' } } })
    const modelCallsBeforeCrash = (await events()).filter(event => event.event === 'model').length
    bot.input(crashTrace, crashText)
    await bot.receive('ack', crashTrace)
    const crashHeld = await delivery(abp.id, crashTrace)
    assert.equal(crashHeld.status, 'desktop')
    const queueBeforeCrash = await historyPage()
    assert.ok(queuedForOwner(queueBeforeCrash, crashHeld.id))
    assert.equal(queuedForOwner(queueBeforeCrash, crashRemoved.id), undefined)
    const crashDisconnect = once(socket, 'close', { signal: AbortSignal.timeout(15000) })
    await crash()
    await crashDisconnect
    host = await start(patch)
    const afterCrash = await catalog()
    assert.equal(afterCrash.nodes.find(node => node.id === weixin.id)?.desired, 'stopped')
    assert.equal(afterCrash.statuses.find(row => row.id === weixin.id)?.state, 'stopped')
    assert.equal(afterCrash.statuses.find(row => row.id === weixin.id)?.connected, false)
    assert.equal(afterCrash.statuses.find(row => row.id === disabledWeixin.id)?.connected, false)
    assert.equal(afterCrash.deliveries.find(row => row.id === crashHeld.id)?.status, 'desktop')
    const recoveredQueue = await historyPage()
    assert.equal(queuedForOwner(recoveredQueue, crashHeld.id)?.id, queuedForOwner(queueBeforeCrash, crashHeld.id)?.id)
    assert.equal(queuedForOwner(recoveredQueue, crashRemoved.id), undefined)
    assert.equal((await events()).filter(event => event.event === 'model').length, modelCallsBeforeCrash)
    assert.ok(!connection.frames.some(frame => frame.trace_id === crashTrace && frame.type === 'result.final'))
    connection = await connectAbp(host.origin, afterCrash.statuses.find(value => value.id === abp.id), abpToken)
    socket = connection.socket
    bot = exchange(connection, abp)
    bot.send('hello', 'takeover-after-crash-hello', {})
    await bot.receive('hello_ack', 'takeover-after-crash-hello')
    await ownedRequest('atlas-takeover-after-crash', 'ATLAS_OWNER_HANDLING_AFTER_CRASH')
    const crashHistory = await eventually(historyPage, page => {
      const consumed = page.records.find(row => row.event.type === 'user/message' && JSON.stringify(row.event.data).includes(crashText))
      return consumed && page.records.some(row => row.event.type === 'turn/end' && row.event.seq > consumed.event.seq)
    }, 'The recovered native inbox did not deliver the Bot message after SIGKILL')
    const crashMessages = crashHistory.records.filter(row => row.event.type === 'user/message').map(row => JSON.stringify(row.event.data))
    assert.equal(crashMessages.filter(value => value.includes(crashText)).length, 1)
    assert.ok(!crashMessages.some(value => value.includes(crashRemovedText)))
    assert.ok(!connection.frames.some(frame => frame.trace_id === crashTrace && frame.type === 'result.final'))

    const nextDisconnect = once(socket, 'close', { signal: AbortSignal.timeout(15000) })
    await stop()
    await nextDisconnect
    host = await start(patch)
    const settledHistory = await historyPage()
    assert.equal(queuedForOwner(settledHistory, crashHeld.id), undefined)
    assert.equal(queuedForOwner(settledHistory, crashRemoved.id), undefined)
    assert.equal(settledHistory.records.filter(row => row.event.type === 'user/message' &&
      JSON.stringify(row.event.data).includes(crashText)).length, 1)

    await writeFile(blockResume, first.sessionId, { flag: 'wx' })
    connection = await connectAbp(host.origin, (await catalog()).statuses.find(value => value.id === abp.id), abpToken)
    socket = connection.socket
    bot = exchange(connection, abp)
    bot.send('hello', 'before-admission-crash-hello', {})
    await bot.receive('hello_ack', 'before-admission-crash-hello')
    const admittedTrace = 'abp-crash-after-admission'
    const admittedText = 'ATLAS_ACKNOWLEDGED_BEFORE_NATIVE_QUEUE'
    const modelCallsBeforeAdmission = (await events()).filter(event => event.event === 'model').length
    bot.input(admittedTrace, admittedText)
    const admittedAck = await bot.receive('ack', admittedTrace)
    const admittedId = admittedAck.payload.delivery_id
    assert.equal(admittedAck.payload.accepted, true)
    await eventually(events, rows => rows.some(event => event.event === 'resume-blocked' && event.sessionId === first.sessionId),
      'The original DSH agent did not reach the test barrier before native enqueue')
    assert.equal((await catalog()).deliveries.find(row => row.id === admittedId)?.status, 'received')
    assert.equal(queuedForOwner(await historyPage(), admittedId), undefined)
    const admittedDisconnect = once(socket, 'close', { signal: AbortSignal.timeout(15000) })
    await crash()
    await admittedDisconnect
    await unlink(blockResume)
    host = await start(patch)
    const pendingAdmission = (await catalog()).deliveries.find(row => row.id === admittedId)
    assert.equal(pendingAdmission?.status, 'received', `Acknowledged manual delivery was lost before native enqueue: ${pendingAdmission?.error}`)
    assert.equal((await events()).filter(event => event.event === 'model').length, modelCallsBeforeAdmission)
    await ownedRequest('atlas-takeover-after-admission-crash', 'ATLAS_OWNER_HANDLING_AFTER_ADMISSION_CRASH')
    const admittedHistory = await eventually(historyPage, page => {
      const consumed = page.records.find(row => row.event.type === 'user/message' && JSON.stringify(row.event.data).includes(admittedText))
      return consumed && page.records.some(row => row.event.type === 'turn/end' && row.event.seq > consumed.event.seq)
    }, 'The owner did not receive the acknowledged Bot message')
    assert.equal(admittedHistory.records.filter(row => row.event.type === 'user/message' && JSON.stringify(row.event.data).includes(admittedText)).length, 1)
    assert.equal((await delivery(abp.id, admittedTrace)).status, 'desktop')

    connection = await connectAbp(host.origin, (await catalog()).statuses.find(value => value.id === abp.id), abpToken)
    socket = connection.socket
    bot = exchange(connection, abp)
    bot.send('hello', 'before-settlement-crash-hello', {})
    await bot.receive('hello_ack', 'before-settlement-crash-hello')
    bot.input('retransmitted-after-ack-crash', admittedText, { id: admittedTrace })
    assert.equal((await bot.receive('ack', 'retransmitted-after-ack-crash')).payload.delivery_id, admittedId)
    assert.equal(queuedForOwner(await historyPage(), admittedId), undefined)
    const savedTrace = 'abp-crash-after-native-write'
    const savedText = 'ATLAS_NATIVE_QUEUE_SAVED_BEFORE_BOT_SETTLEMENT'
    await writeFile(blockQueueFlush, JSON.stringify({ sessionId: first.sessionId, text: savedText }), { flag: 'wx' })
    bot.input(savedTrace, savedText)
    const savedId = (await bot.receive('ack', savedTrace)).payload.delivery_id
    await eventually(events, rows => rows.some(event => event.event === 'queue-saved-before-settlement' && event.sessionId === first.sessionId),
      'The native queue did not flush before the test barrier')
    const savedQueue = queuedForOwner(await historyPage(), savedId)
    assert.ok(savedQueue)
    assert.equal((await catalog()).deliveries.find(row => row.id === savedId)?.status, 'received')
    const savedDisconnect = once(socket, 'close', { signal: AbortSignal.timeout(15000) })
    await crash()
    await savedDisconnect
    await unlink(blockQueueFlush)
    host = await start(patch)
    assert.equal(queuedForOwner(await historyPage(), savedId)?.id, savedQueue.id)
    await ownedRequest('atlas-takeover-after-native-write', 'ATLAS_OWNER_HANDLING_AFTER_NATIVE_WRITE')
    const savedHistory = await eventually(historyPage, page => {
      const consumed = page.records.find(row => row.event.type === 'user/message' && JSON.stringify(row.event.data).includes(savedText))
      return consumed && page.records.some(row => row.event.type === 'turn/end' && row.event.seq > consumed.event.seq)
    }, 'The persisted Bot message did not reach the owner')
    const nativeEnqueues = savedHistory.records.filter(row => row.event.type === 'agent/inbox/spliced'
      && row.event.data.inserted.some(message => message.source.kind === 'atlas-channel' && message.source.deliveryId === savedId))
    assert.equal(nativeEnqueues.length, 1)
    assert.equal((await delivery(abp.id, savedTrace)).status, 'desktop')

    await change('takeover', { key: activeBinding.key, mode: 'bot' })
    connection = await connectAbp(host.origin, (await catalog()).statuses.find(value => value.id === abp.id), abpToken)
    socket = connection.socket
    bot = exchange(connection, abp)
    bot.send('hello', 'cold-hello', {})
    await bot.receive('hello_ack', 'cold-hello')
    bot.input('abp-cold-replay', 'ATLAS_FIRST_DELIVERY', { id: 'abp-first' })
    await bot.receive('ack', 'abp-cold-replay')
    bot.input('abp-after-restart', 'ATLAS_AFTER_RESTART')
    const continued = await bot.receive('result.final', 'abp-after-restart')
    assert.equal(continued.payload.reply_parts[0].text, 'Controlled Atlas Bot response')
    bot.send('ack', 'abp-after-restart', { accepted: true, receipt: 'restart-platform-receipt' })
    const resumed = await delivery(abp.id, 'abp-after-restart')
    assert.equal(resumed.status, 'delivered')
    assert.equal(resumed.sessionId, first.sessionId)
    await acknowledgePreview(host)
    const removalPage = await openBrowser()
    let removal
    let atlasClientPresentOnReload
    try {
      await removalPage.goto(host.launchUrl)
      await sidebarMode(removalPage, 'In one list')
      await sidebarRow(removalPage, ordinary).waitFor({ timeout: 15000 })
      const released = once(socket, 'close', { signal: AbortSignal.timeout(15000) })
      const [removed] = await Promise.all([call(host, 'pluginManager/removeBundle', { name: bundle }), released])
      removal = removed
      await removalPage.reload()
      await sidebarMode(removalPage, 'In one list')
      await sidebarRow(removalPage, ordinary).waitFor({ timeout: 15000 })
      await sidebarRow(removalPage, first.sessionId).waitFor({ timeout: 15000 })
      atlasClientPresentOnReload = await removalPage.evaluate(name => window.__DSH_BOOT__.entries.some(row => row.id === name), bundle)
    } catch (error) {
      throw new Error(redact(`${await removalPage.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
    } finally { await removalPage.close() }
    assert.equal(removal.application, 'applied')
    assert.equal((await request(host, 'atlasChannels/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    const afterRemoval = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId: first.sessionId }, maxMessages: 100 } })
    assert.match(JSON.stringify(afterRemoval), /ATLAS_AFTER_RESTART/u)
    assert.deepEqual(failure, [])
    await stop()
    host = await start()
    const restartedPage = await openBrowser()
    try {
      await restartedPage.goto(host.launchUrl)
      await sidebarMode(restartedPage, 'In one list')
      await sidebarRow(restartedPage, ordinary).waitFor({ timeout: 15000 })
      await sidebarRow(restartedPage, first.sessionId).waitFor({ timeout: 15000 })
      await sidebarRow(restartedPage, first.sessionId).click()
      const originalNode = transcript(restartedPage, first.sessionId).locator(`[data-chat-node-key=${JSON.stringify(botChatKey)}]`)
      await originalNode.waitFor({ timeout: 15000 })
      assert.ok(['context', 'turn-trigger'].includes(await originalNode.getAttribute('data-chat-flow-kind')))
      assert.equal(await originalNode.getByText('Bot', { exact: true }).count(), 0)
      assert.equal(await restartedPage.evaluate(name => window.__DSH_BOOT__.entries.some(row => row.id === name), bundle), false)
      assert.equal(await restartedPage.getByRole('button', { name: 'Search chat history', exact: true }).count(), 0)
    } finally { await restartedPage.close() }
    await stop()
    install()
    const originalPatch = join(runDirectory, 'channels-original-workspace.overlay.yml')
    const overlays = JSON.parse(await readFile(patch, 'utf8'))
    await writeFile(originalPatch, JSON.stringify([...overlays, { id: 'ui-workspace', disabled: false }]), { flag: 'wx' })
    host = await start(originalPatch)
    assert.ok((await catalog()).deliveries.some(row => row.id === first.id && row.status === 'delivered'))
    const originalPage = await openBrowser()
    try {
      await originalPage.goto(host.launchUrl)
      await originalPage.getByRole('button', { name: 'Search chat history', exact: true }).first().waitFor({ timeout: 15000 })
      await sidebarMode(originalPage, 'In one list')
      await sidebarRow(originalPage, ordinary).waitFor({ timeout: 15000 })
      await sidebarRow(originalPage, first.sessionId).waitFor({ timeout: 15000 })
    } finally { await originalPage.close() }
    assert.equal(polls, pollsAtStop)
    assert.equal(disabledPolls, 0)
    console.log(JSON.stringify({ unauthorizedRpcAndAbpRejected: true, adapterReceiptRequired: true, duplicateIdIgnored: true,
      wrongSenderCannotApprove: true, allowedOnceNativeApproval: true, nativeRejection: true,
      weixinAuthorization: true, weixinLoopbackDelivery: true, weixinImageReadAndReply: true, pauseKeepsReceiptCount: true,
      pausedWeixinReceivedAfterColdRestart: true, resumeAndStopControlsMatchConnection: true,
      stoppedAndDisabledWeixinDidNotPoll: true,
      qqWebhookAndGateway: true, wecomEncryptedCallback: true, nativeSessionReadable: true, browserBotList: true,
      nativeChatNavigation: true, scopedHistorySearch: true, globalBotGroup: true, ordinaryMatchingMessageExcluded: true,
      directBotTextAndImageWithSourceLabel: true, ordinaryMessageWithoutBotLabel: true, originalBotMessageSourcePreserved: true,
      stockConnectionReadinessWarnings,
      nativeBotContextRestoredAfterRestart: true,
      workspaceAndFlatListsExcludeKnownBots: true, ordinarySidebarNavigation: true, originalSidebarRestoredOnReload: true,
      atlasClientPresentOnReload, originalSidebarRestoredAfterRestart: true, originalWorkspaceOverridePreserved: true,
      takeoverQueuedAndConsumedInNativeTurn: true, takeoverQueueRestoredAfterRestart: true, ownerDiscardSurvivedRestart: true,
      takeoverQueueRestoredAfterSigkill: true, ownerDiscardSurvivedSigkill: true, takeoverRecoveryDidNotWakeModel: true,
      consumedTakeoverMessageStayedOutOfQueueAfterNextRestart: true, manualTakeoverRecoveryDidNotReplyViaAbp: true,
      acknowledgedManualAdmissionRestoredBeforeNativeWrite: true, acknowledgedManualRetransmissionDeduplicated: true,
      crashAfterNativeWriteDoesNotQueueTwice: true,
      botMessageFocusedBySeq: true, restartReconnectedAbp: true, resumedSameSession: true, hotRemoval: removal.application,
      hotRemovalClosedSocket: true, reinstallReadBack: true }, null, 2))
  } finally {
    socket?.terminate()
    for (const connection of gateway.clients) connection.terminate()
    await new Promise(resolve => gateway.close(resolve))
    platform.closeAllConnections()
    await new Promise(resolve => platform.close(resolve))
  }
}
