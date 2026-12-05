import { createCipheriv, createDecipheriv } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { WeixinMedia } from '../src/media.ts'
import { sendNative } from '../src/native.ts'
import { channelIncomingSchema, channelStateSchema } from '../src/schema.ts'
import { objectOf, type PlatformObject } from '../src/protocol.ts'
import { nodeFixture, openHarness } from './harness.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64')
const key = Buffer.from('0123456789abcdef')
const incoming = { messageId: 'image-message', conversation: 'private:user', sender: 'user', text: 'picture', scene: 'private' as const, target: 'user', contextToken: 'synthetic-context' }
const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

function encrypt(data: Buffer, secret = key): Buffer {
  const cipher = createCipheriv('aes-128-ecb', secret, null)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

async function platform() {
  const requests: Array<{ path: string; body: Buffer }> = []
  const sent: PlatformObject[] = []
  let updates: unknown[] = []
  let download = encrypt(png)
  let uploadStatus = 200
  let sendResult: PlatformObject = { ret: 0 }
  let imageSendResult: PlatformObject = { ret: 0 }
  let updatesResult: PlatformObject | undefined
  let sendFault: { kind: 'text' | 'image'; mode: 'malformed' | 'disconnect' | 'timeout' } | undefined
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        if (!Buffer.isBuffer(chunk)) throw new Error('Expected HTTP bytes')
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)
      const path = request.url ?? ''
      requests.push({ path, body })
      if (path.startsWith('/c2c/download')) { response.writeHead(200); response.end(download); return }
      if (path.startsWith('/redirect')) { response.writeHead(302, { location: '/c2c/download' }); response.end(); return }
      if (path.startsWith('/c2c/upload')) { response.writeHead(uploadStatus, { 'x-encrypted-param': 'final-download-parameter' }); response.end(); return }
      let result: PlatformObject = {}
      if (path === '/ilink/bot/getupdates') { result = updatesResult ?? { msgs: updates, get_updates_buf: 'cursor' }; updates = [] }
      else if (path === '/ilink/bot/getuploadurl') result = { upload_param: 'initial-upload-parameter' }
      else if (path === '/ilink/bot/sendmessage') {
        const parsed = objectOf(JSON.parse(body.toString('utf8')))
        sent.push(parsed)
        const items = objectOf(parsed.msg).item_list
        const kind = Array.isArray(items) && objectOf(items[0]).type === 2 ? 'image' : 'text'
        if (sendFault?.kind === kind) {
          if (sendFault.mode === 'malformed') { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{'); return }
          if (sendFault.mode === 'disconnect') response.destroy()
          return
        }
        result = kind === 'image' ? imageSendResult : sendResult
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(result))
    })().catch((error: unknown) => response.destroy(new Error('Synthetic media server failed', { cause: error })))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing server address')
  cleanup.push(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() =>{  resolve() })) })
  return {
    origin: `http://127.0.0.1:${address.port}`, requests, sent,
    updates(value: unknown[]) { updates = value }, download(value: Buffer) { download = value },
    uploadStatus(value: number) { uploadStatus = value }, sendResult(value: PlatformObject) { sendResult = value },
    imageSendResult(value: PlatformObject) { imageSendResult = value },
    updatesResult(value: PlatformObject) { updatesResult = value },
    sendFault(kind: 'text' | 'image', mode: 'malformed' | 'disconnect' | 'timeout') { sendFault = { kind, mode } },
  }
}

class ImageAdapter extends MockAdapter {
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { ...await super.resolveModel(provider, model), inputModalities: ['text', 'image'] }
  }
}

async function mount(peer: Awaited<ReturnType<typeof platform>>, adapter = new MockAdapter([]), present = false) {
  const h = await openHarness(adapter, undefined, { mediaCdnOrigin: peer.origin }, present)
  cleanup.push(() => h.close())
  const media = new WeixinMedia(h.ctx.attachments, { cdnOrigin: peer.origin, maxBytes: 8388608, requestTimeoutMs: 3000 })
  return { ...h, media }
}

function imagePayload(media: PlatformObject, image: PlatformObject = {}): PlatformObject {
  return { item_list: [{ type: 2, image_item: { media, ...image } }] }
}

describe('Weixin native image transport', () => {
  it('requires authenticated polling evidence and restarts after an explicit expired-credential result', async () => {
    const peer = await platform()
    peer.updatesResult({})
    const h = await mount(peer)
    const node = nodeFixture(h.root, 'poll-evidence', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'backoff', connected: false, error: 'platform-response-invalid' }) })
    peer.updatesResult({ ret: -14 })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'waiting-auth', connected: false, error: 'platform-auth-expired' }) })
    peer.updatesResult({ ret: 0, msgs: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'ready', connected: true, error: '' }) })
  })

  it.each(['direct', 'raw-base64', 'hex-base64', 'plaintext'] as const)('admits %s image bytes as a durable native attachment', async (encoding) => {
    const peer = await platform()
    const h = await mount(peer)
    if (encoding === 'plaintext') peer.download(png)
    const encoded = encoding === 'raw-base64' ? key.toString('base64') : Buffer.from(key.toString('hex')).toString('base64')
    const refs = await h.media.receive(imagePayload({ encrypt_query_param: 'private-download', ...(encoding === 'raw-base64' || encoding === 'hex-base64' ? { aes_key: encoded } : {}) }, encoding === 'direct' ? { aeskey: key.toString('hex') } : {}), new AbortController().signal)
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ mediaType: 'image/png', width: 1, height: 1 })
    expect(Buffer.from((await h.ctx.attachments.readImage(refs[0]!)).data)).toEqual(png)
    expect(JSON.stringify(refs)).not.toContain('private-download')
    expect(JSON.stringify(refs)).not.toContain(key.toString('hex'))
  })

  it('rejects foreign origins, redirects, invalid keys and oversized bytes without a plaintext fallback', async () => {
    const peer = await platform()
    const h = await mount(peer)
    const signal = new AbortController().signal
    await expect(h.media.receive(imagePayload({ full_url: 'https://attacker.invalid/image' }), signal)).rejects.toMatchObject({ code: 'media-origin-rejected' })
    await expect(h.media.receive(imagePayload({ full_url: peer.origin + '/redirect' }), signal)).rejects.toThrow()
    expect(peer.requests.some(item => item.path.startsWith('/c2c/download'))).toBe(false)
    await expect(h.media.receive(imagePayload({ encrypt_query_param: 'x' }, { aeskey: 'bad-key' }), signal)).rejects.toMatchObject({ code: 'media-key-invalid' })
    peer.download(png)
    await expect(h.media.receive(imagePayload({ encrypt_query_param: 'x' }, { aeskey: key.toString('hex') }), signal)).rejects.toMatchObject({ code: 'media-decryption-failed' })
    const limited = new WeixinMedia(h.ctx.attachments, { cdnOrigin: peer.origin, maxBytes: 16, requestTimeoutMs: 3000 })
    await expect(limited.receive(imagePayload({ encrypt_query_param: 'x' }), signal)).rejects.toMatchObject({ code: 'media-too-large' })
    expect(channelIncomingSchema.safeParse({ ...incoming, images: [{ attachmentId: 'invalid', mediaType: 'image/png', bytes: -1, width: 1, height: 1 }] }).success).toBe(false)
    expect(channelIncomingSchema.parse(incoming)).not.toHaveProperty('images')
  })

  it('encrypts uploads and uses the final header parameter with a header-only successful response', async () => {
    const peer = await platform()
    const h = await mount(peer)
    const node = nodeFixture(h.root, 'upload-bot', peer.origin, { platform: 'weixin_oc' })
    const ref = await h.ctx.attachments.saveImage({ data: png, mediaType: 'image/png' })
    expect(JSON.parse(await h.media.send(node, incoming, ref, { bot_token: 'synthetic-token' }, new AbortController().signal))).toMatchObject({ accepted: true })
    const uploadRequest = objectOf(JSON.parse(peer.requests.find(item => item.path.endsWith('/getuploadurl'))!.body.toString('utf8')))
    const ciphertext = peer.requests.find(item => item.path.startsWith('/c2c/upload'))!.body
    const decipher = createDecipheriv('aes-128-ecb', Buffer.from(String(uploadRequest.aeskey), 'hex'), null)
    expect(Buffer.concat([decipher.update(ciphertext), decipher.final()])).toEqual(png)
    const item = objectOf((objectOf(peer.sent[0]!.msg).item_list as PlatformObject[])[0])
    expect(objectOf(item.image_item)).toMatchObject({ mid_size: ciphertext.byteLength, media: { encrypt_query_param: 'final-download-parameter', aes_key: Buffer.from(String(uploadRequest.aeskey)).toString('base64'), encrypt_type: 1 } })
  })

  it.each([
    [{ ret: -14 }, 'platform-auth-expired', 'platform-auth-expired'],
    [{ ret: 400 }, 'platform-rejected', 'platform-rejected'],
  ] as const)('preserves known send failures: %j', async (result, textCode, imageCode) => {
    const peer = await platform()
    peer.sendResult(result)
    peer.imageSendResult(result)
    const h = await mount(peer)
    const node = nodeFixture(h.root, 'evidence-bot', peer.origin, { platform: 'weixin_oc' })
    const signal = new AbortController().signal
    const ref = await h.ctx.attachments.saveImage({ data: png, mediaType: 'image/png' })
    await expect(sendNative(node, incoming, 'text', { bot_token: 'synthetic-token' }, 3000, signal, 1)).rejects.toMatchObject({ code: textCode })
    await expect(h.media.send(node, incoming, ref, { bot_token: 'synthetic-token' }, signal)).rejects.toMatchObject({ code: imageCode })
  })

  it.each([
    ['text', {}], ['image', {}], ['text', { message_id: 'optional-id' }], ['image', { message_id: 'optional-id' }],
  ] as const)('accepts a successful %s JSON acknowledgement with optional fields %j', async (kind, result) => {
    const peer = await platform()
    peer.sendResult(result)
    peer.imageSendResult(result)
    const h = await mount(peer)
    const node = nodeFixture(h.root, 'empty-json', peer.origin, { platform: 'weixin_oc' })
    const signal = new AbortController().signal
    const ref = await h.ctx.attachments.saveImage({ data: png, mediaType: 'image/png' })
    const receipt = kind === 'text' ? await sendNative(node, incoming, 'text', { bot_token: 'synthetic-token' }, 3000, signal, 1)
      : await h.media.send(node, incoming, ref, { bot_token: 'synthetic-token' }, signal)
    expect(JSON.parse(receipt)).toMatchObject({ accepted: true })
    expect(peer.sent).toHaveLength(1)
  })

  it.each([
    ['text', 'malformed'], ['image', 'malformed'], ['text', 'disconnect'], ['image', 'disconnect'], ['text', 'timeout'], ['image', 'timeout'],
  ] as const)('does not confirm a %s send after a %s result', async (kind, fault) => {
    const peer = await platform()
    peer.sendFault(kind, fault)
    const h = await mount(peer)
    const media = new WeixinMedia(h.ctx.attachments, { cdnOrigin: peer.origin, maxBytes: 8388608, requestTimeoutMs: 1000 })
    const node = nodeFixture(h.root, 'uncertain-send', peer.origin, { platform: 'weixin_oc' })
    const signal = new AbortController().signal
    const ref = await h.ctx.attachments.saveImage({ data: png, mediaType: 'image/png' })
    const sending = kind === 'text' ? sendNative(node, incoming, 'text', { bot_token: 'synthetic-token' }, 1000, signal, 1)
      : media.send(node, incoming, ref, { bot_token: 'synthetic-token' }, signal)
    if (kind === 'image') await expect(sending).rejects.toMatchObject({ code: 'media-send-outcome-unknown' })
    else await expect(sending).rejects.toThrow()
    expect(peer.sent).toHaveLength(1)
  })

  it.each(['result.png', 'native-attachment'])('logs an inbound image and sends explicitly presented %s with separate receipts and previews', async (filename) => {
    const peer = await platform()
    peer.sendResult({})
    peer.imageSendResult({})
    let path = ''
    const adapter = new ImageAdapter([() => toolCallResponse('present-image', 'present', { files: [{ path }] }), textResponse('picture reply')])
    const h = await mount(peer, adapter, true)
    path = join(h.root, filename)
    await writeFile(path, png)
    const node = nodeFixture(h.root, 'native-images', peer.origin, { platform: 'weixin_oc', toolAllow: ['present'] })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    const payload = { message_id: 'image-only', from_user_id: 'user', context_token: incoming.contextToken, message_type: 1, ...imagePayload({ encrypt_query_param: 'private-download' }, { aeskey: key.toString('hex') }) }
    peer.updates([payload])
    await h.ctx.atlasChannels.control(node.id, 'running')
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    const delivery = h.ctx.atlasChannels.catalog().deliveries[0]!
    expect(delivery.incoming).toMatchObject({ text: '', images: [{ mediaType: 'image/png' }] })
    expect(delivery.replyParts?.map(part => [part.type, part.status])).toEqual([['text', 'delivered'], ['image', 'delivered']])
    expect(peer.sent).toHaveLength(2)
    expect(adapter.requests).toHaveLength(2)
    expect(JSON.stringify(adapter.requests[0]?.messages)).toContain('"type":"image"')
    expect(await h.ctx.atlasChannels.imagePreview(delivery.id, 'incoming', 0, new AbortController().signal)).toMatchObject({ dataUrl: 'data:image/png;base64,' + png.toString('base64') })
    expect(await h.ctx.atlasChannels.imagePreview(delivery.id, 'reply', 1, new AbortController().signal)).toMatchObject({ dataUrl: 'data:image/png;base64,' + png.toString('base64') })
    await expect(h.ctx.atlasChannels.imagePreview(delivery.id, 'reply', 0, new AbortController().signal)).rejects.toThrow()
    const session = h.ctx.agents.get(delivery.sessionId!)!.session
    await h.ctx.sessions.flush(session)
    const persisted = await h.ctx.sessionPersistence.open(session.id, 'read')
    const recorded = await persisted.read()
    await persisted.close()
    expect(JSON.stringify(recorded.events.find(event => event.type === 'user/message'))).toContain('"type":"image"')
    expect(recorded.events.some(event => event.type === 'deliverables/presented')).toBe(true)
    expect(h.ctx.atlasChannels.exportBackup()).not.toContain('private-download')
    expect(h.ctx.atlasChannels.exportBackup()).not.toContain(incoming.contextToken)
    peer.updates([payload])
    await vi.waitFor(() =>{  expect(peer.requests.filter(item => item.path === '/ilink/bot/getupdates').length).toBeGreaterThan(3) })
    expect(adapter.requests).toHaveLength(2)
    expect(peer.sent).toHaveLength(2)
    await h.close(false)
    cleanup.pop()
    const restarted = await openHarness(new MockAdapter([]), h.root, { mediaCdnOrigin: peer.origin })
    cleanup.push(() => restarted.close())
    const restoredImage = restarted.ctx.atlasChannels.catalog().deliveries[0]!.incoming.images![0]!
    expect(Buffer.from((await restarted.ctx.attachments.readImage(restoredImage)).data)).toEqual(png)
    expect(restarted.ctx.atlasChannels.catalog().deliveries[0]?.replyParts?.map(part => part.status)).toEqual(['delivered', 'delivered'])
    const state = channelStateSchema.parse(objectOf(JSON.parse(restarted.ctx.atlasChannels.exportBackup())).state)
    const unfinished = state.deliveries[0]!
    unfinished.status = 'delivering'
    unfinished.replyParts![1]!.status = 'sending'
    unfinished.replyParts!.push({ type: 'text', status: 'pending', receipt: '', error: '' })
    const empty = await mount(peer)
    await empty.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state }))
    expect(empty.ctx.atlasChannels.catalog().deliveries[0]).toMatchObject({ status: 'unknown', error: 'interrupted-restore', replyParts: [
      { status: 'delivered' }, { status: 'unknown', error: 'delivery-outcome-unknown' }, { status: 'cancelled', error: 'reply-not-sent' },
    ] })
  })

  it('reports a non-image present result before sending a reply', async () => {
    const peer = await platform()
    let path = ''
    const adapter = new MockAdapter([() => toolCallResponse('present-file', 'present', { files: [{ path }] }), textResponse('file reply')])
    const h = await mount(peer, adapter, true)
    path = join(h.root, 'result.txt')
    await writeFile(path, 'not an image')
    const node = nodeFixture(h.root, 'native-file', peer.origin, { platform: 'weixin_oc', toolAllow: ['present'] })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    const id = await h.ctx.atlasChannels.receive(node.id, incoming)
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries.find(item => item.id === id)).toMatchObject({ status: 'failed', error: 'media-image-unsupported' }) }, { timeout: 10000 })
    expect(peer.sent).toHaveLength(0)
  })

  it('keeps an admitted image available when the selected model cannot read images', async () => {
    const peer = await platform()
    const adapter = new MockAdapter([])
    const h = await mount(peer, adapter)
    const node = nodeFixture(h.root, 'text-model', peer.origin, { platform: 'weixin_oc' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    peer.updates([{ message_id: 'image-model-required', from_user_id: 'user', context_token: incoming.contextToken, ...imagePayload({ encrypt_query_param: 'x' }, { aeskey: key.toString('hex') }) }])
    await h.ctx.atlasChannels.control(node.id, 'running')
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().deliveries[0]).toMatchObject({ status: 'failed', error: 'image-model-unavailable' }) })
    expect(adapter.requests).toHaveLength(0)
    expect(peer.sent).toHaveLength(0)
    const ref = h.ctx.atlasChannels.catalog().deliveries[0]!.incoming.images![0]!
    expect(Buffer.from((await h.ctx.attachments.readImage(ref)).data)).toEqual(png)
  })

  it.each([
    ['upload', 'failed', 'media-http'], ['unknown', 'unknown', 'delivery-outcome-unknown'], ['expired', 'failed', 'platform-auth-expired'],
  ] as const)('preserves a delivered text receipt when the image has an %s result', async (failure, status, code) => {
    const peer = await platform()
    if (failure === 'upload') peer.uploadStatus(503)
    else if (failure === 'expired') peer.imageSendResult({ ret: -14 })
    else peer.sendFault('image', 'malformed')
    const adapter = new ImageAdapter([])
    const h = await mount(peer, adapter)
    const ref = await h.ctx.attachments.saveImage({ data: png, mediaType: 'image/png' })
    const reply = [...textResponse('text accepted')]
    reply.splice(reply.length - 2, 0, { type: 'block-start', index: 1, blockType: 'image' }, { type: 'block-end', index: 1, block: { type: 'image', attachment: ref } })
    const imageAdapter = new ImageAdapter([reply])
    const dispose = h.ctx.llm.registerAdapter(['image-fixture'], imageAdapter)
    cleanup.push(async () => { dispose() })
    const node = nodeFixture(h.root, 'partial-images', peer.origin, { platform: 'weixin_oc', provider: 'image-fixture' })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    const payload = { message_id: 'partial', from_user_id: 'user', context_token: incoming.contextToken, item_list: [{ type: 1, text_item: { text: 'send picture' } }] }
    peer.updates([payload])
    await h.ctx.atlasChannels.control(node.id, 'running')
    await vi.waitFor(() =>{  expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe(status) }, { timeout: 10000 })
    const delivery = h.ctx.atlasChannels.catalog().deliveries[0]!
    expect(delivery.error).toBe(code)
    expect(delivery.replyParts?.[0]).toMatchObject({ type: 'text', status: 'delivered' })
    expect(delivery.replyParts?.[0]?.receipt).toContain('accepted')
    expect(delivery.replyParts?.[1]).toMatchObject({ type: 'image', status, error: code })
    expect(delivery.receipt).toContain('weixin-http')
    if (failure === 'expired') expect(h.ctx.atlasChannels.catalog().statuses[0]?.state).toBe('waiting-auth')
    if (failure === 'unknown') {
      const polled = peer.requests.filter(item => item.path === '/ilink/bot/getupdates').length
      peer.updates([payload])
      await vi.waitFor(() => { expect(peer.requests.filter(item => item.path === '/ilink/bot/getupdates').length).toBeGreaterThan(polled) })
      expect(imageAdapter.requests).toHaveLength(1)
      expect(peer.sent).toHaveLength(2)
      expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('unknown')
    }
  })
})
