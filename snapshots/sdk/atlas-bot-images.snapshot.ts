/** 微信图片经真实 SDK profile 进入原生会话，并逐项回送到本机协议服务。 */
import { createCipheriv, createDecipheriv } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import {
  assertPersistedSessionVersion, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  latestPersistedSessionPaths, materializeProfilePatch, normalizeSessionSnapshots,
  normalizedHeaders, normalizedSystemPrompts, normalizedToolSchemas, parseSnapshotManifest,
  redactSessionSnapshotIds, REPLAY_CREDENTIAL_ENV, scrubSessionSnapshot, sessionFixtureName,
  sessionHeaderVersion, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'

const dir = fileURLToPath(new URL('./atlas-bot-images/', import.meta.url))
const author = process.env.DSH_ATLAS_BOT_IMAGES_AUTHOR === '1'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64')
const key = Buffer.from('0123456789abcdef')

async function openPeer() {
  const cipher = createCipheriv('aes-128-ecb', key, null)
  const encrypted = Buffer.concat([cipher.update(png), cipher.final()])
  const polls = new Set<ServerResponse>()
  const requests: Array<{ path: string; body: Buffer; authorization: string | undefined }> = []
  let released = false
  let inputSent = false
  const publish = (response: ServerResponse) => {
    inputSent = true
    polls.delete(response)
    response.writeHead(200, { 'content-type': 'application/json' })
    const input = {
      message_id: 'synthetic-image-input', message_type: 1, from_user_id: 'synthetic-user', context_token: 'synthetic-image-context',
      item_list: [{ type: 2, image_item: { aeskey: key.toString('hex'), media: { encrypt_query_param: 'synthetic-image-download' } } }],
    }
    response.end(JSON.stringify({ ret: 0, get_updates_buf: 'synthetic-image-cursor', msgs: [input, input] }))
  }
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks)
      const path = request.url ?? ''
      requests.push({ path, body, authorization: request.headers.authorization })
      if (path === '/ilink/bot/getupdates') {
        polls.add(response)
        response.once('close', () => { polls.delete(response) })
        if (released && !inputSent) publish(response)
      } else if (path.startsWith('/c2c/download?')) {
        response.writeHead(200); response.end(encrypted)
      } else if (path === '/ilink/bot/getuploadurl') {
        response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ret: 0, upload_param: 'synthetic-upload-parameter' }))
      } else if (path.startsWith('/c2c/upload?')) {
        response.writeHead(200, { 'x-encrypted-param': 'synthetic-final-download' }); response.end()
      } else if (path === '/ilink/bot/sendmessage') {
        response.writeHead(200, { 'content-type': 'application/json' }); response.end('{}')
      } else { response.writeHead(404); response.end() }
    })().catch((error: unknown) => response.destroy(new Error('Synthetic image protocol failed', { cause: error })))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Synthetic image server has no TCP port')
  return {
    origin: `http://127.0.0.1:${address.port}`, requests,
    release() { released = true; const pending = [...polls][0]; if (pending !== undefined) publish(pending) },
    async close() { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) },
  }
}

it('replays native Atlas Bot image input, model content and separately accepted image replies', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-bot-images-sdk-')))
  const peer = await openPeer().catch(async (error: unknown) => { await rm(cwd, { recursive: true, force: true }); throw error })
  let harness: DeepSeekHarness | undefined
  try {
    const home = join(cwd, '.dsh')
    const id = 'fixture-image-session'
    const profile = 'sdk'
    const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
    expect(manifest.recording).toBe('authored')
    const fixture = author ? undefined : await readFile(join(dir, sessionFixtureName(0, SESSION_FORMAT_VERSION)), 'utf8')
    const tasks = author ? ['Initialize Atlas Bot image scenario'] : parseSessionLog(fixture ?? '').flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
      ? [event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')] : [])
    expect(tasks).toHaveLength(1)
    const patchRoot = join(cwd, '.patches')
    await mkdir(patchRoot)
    const patches = ['cordis.yml', author ? 'author.cordis.yml' : 'cordis.snapshot.yml']
      .map((name, index) => materializeProfilePatch(join(dir, name), cwd, profile, patchRoot, index))
    const replay = join(cwd, 'input-session.jsonl')
    if (fixture !== undefined) await writeFile(replay, fixture.replaceAll('{{cwd}}', cwd))
    harness = new DeepSeekHarness({
      profile, patches, dshHome: home, processCwd: cwd, cwd, provider: 'atlas-images-controlled', model: 'atlas-image-test',
      initializeTimeoutMs: 110000, requestTimeoutMs: 110000,
      env: { ...REPLAY_CREDENTIAL_ENV, DSH_TELEMETRY_DISABLED: '1', DSH_AGENTS_HOME: join(cwd, '.agents'),
        DSH_ATLAS_IMAGE_ORIGIN: peer.origin, DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_PROVIDER: 'atlas-images-controlled', DSH_SNAPSHOT_MODEL: 'atlas-image-test',
        ...(fixture === undefined ? {} : { DSH_SNAPSHOT_FILE: replay }),
      },
    })
    await harness.start()
    const result = await harness.session(id).run(tasks[0] ?? '')
    expect(result).toMatchObject({ finishReason: 'completed', finalResponse: 'Atlas Bot image initialized.' })
    peer.release()
    type Evidence = { modelImage: ImageAttachmentRef; incomingImages: ImageAttachmentRef[]; replyParts: Array<{ type: string; status: string; receipt: string; attachment?: ImageAttachmentRef }>; receipt: string; sessionId: string }
    let evidence: Evidence | undefined
    await vi.waitFor(async () => {
      evidence = JSON.parse(await readFile(join(home, 'image-evidence.json'), 'utf8')) as Evidence
      expect(evidence.modelImage).toMatchObject({ attachmentId: expect.stringMatching(/^sha256:/u), mediaType: 'image/png', width: 1, height: 1 })
      expect(evidence.incomingImages).toEqual([evidence.modelImage])
      expect(evidence.replyParts.map(part => [part.type, part.status])).toEqual([['text', 'delivered'], ['image', 'delivered']])
      expect(evidence.replyParts[1]?.attachment).toEqual(evidence.modelImage)
      expect(evidence.replyParts.map(part => JSON.parse(part.receipt))).toMatchObject([{ accepted: true, messageId: '' }, { accepted: true, messageId: '' }])
      expect(JSON.parse(evidence.receipt)).toEqual(evidence.replyParts.map(part => part.receipt))
      expect(evidence.sessionId).toBe(id)
    }, { timeout: 30000, interval: 100 })
    await vi.waitFor(() => expect(peer.requests.filter(request => request.path === '/ilink/bot/getupdates').length).toBeGreaterThan(1))
    expect(peer.requests.filter(request => request.path === '/ilink/bot/getuploadurl')).toHaveLength(1)
    const upload = peer.requests.find(request => request.path === '/ilink/bot/getuploadurl')
    expect(upload?.authorization).toBe('Bearer synthetic-image-token')
    const metadata = JSON.parse(upload?.body.toString('utf8') ?? '{}') as { aeskey: string; filesize: number }
    const ciphertext = peer.requests.find(request => request.path.startsWith('/c2c/upload?'))
    expect(ciphertext?.authorization).toBeUndefined()
    const decipher = createDecipheriv('aes-128-ecb', Buffer.from(metadata.aeskey, 'hex'), null)
    expect(Buffer.concat([decipher.update(ciphertext?.body ?? Buffer.alloc(0)), decipher.final()])).toEqual(png)
    const replies = peer.requests.filter(request => request.path === '/ilink/bot/sendmessage').map(request => JSON.parse(request.body.toString('utf8')) as Record<string, unknown>)
    expect(replies).toMatchObject([
      { msg: { item_list: [{ type: 1, text_item: { text: 'Atlas image reply verified.' } }] } },
      { msg: { item_list: [{ type: 2, image_item: { mid_size: metadata.filesize, media: { encrypt_query_param: 'synthetic-final-download', aes_key: Buffer.from(metadata.aeskey).toString('base64'), encrypt_type: 1 } } }] } },
    ])
    await harness.close()
    const sessionsRoot = join(home, 'sessions')
    const paths = latestPersistedSessionPaths(await readdir(sessionsRoot, { recursive: true })).map(path => join(sessionsRoot, path))
    const logs = await Promise.all(paths.map(async path => ({ path, content: await readFile(path, 'utf8') })))
    const selected = logs.find(log => (JSON.parse(log.content.split('\n')[0] ?? '{}') as { id?: string }).id === id)
    if (selected === undefined) throw new Error('SDK did not persist the image Session')
    const raw = selected.content
    assertPersistedSessionVersion(basename(selected.path), raw)
    const events = parseSessionLog(raw)
    const incoming = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'atlas-channel')
    expect(incoming).toHaveLength(1)
    expect(incoming[0]).toMatchObject({ data: { content: [{ type: 'image', attachment: evidence?.modelImage }] } })
    expect(events.filter(event => event.type === 'assistant/message').at(-1)).toMatchObject({ data: { message: { content: [{ type: 'text', text: 'Atlas image reply verified.' }, { type: 'image', attachment: evidence?.modelImage }] } } })
    expect(raw).not.toContain('synthetic-image-context')
    expect(raw).not.toContain('synthetic-image-token')
    const context = { sessionIds: [id], cwd }
    const prompts = normalizedSystemPrompts(raw, context)
    const schemas = normalizedToolSchemas(raw, context)
    const promptText = formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1))
    const schemaText = formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1))
    if (author) {
      const normalized = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(raw))])[0]
      if (normalized === undefined) throw new Error('No authored image Session')
      await writeFile(join(dir, sessionFixtureName(0, sessionHeaderVersion(raw, 'Atlas Bot image authored recording'))), normalized)
      await writeFile(join(dir, 'system-prompt.expected.md'), promptText)
      await writeFile(join(dir, 'tool-schemas.expected.json'), schemaText)
      await writeFile(join(dir, 'snapshot.yml'), `version: 1\nscenario: atlas-bot-images\nprofile: sdk\ncomposition: sdk-atlas-bot-images\nrecording: authored\nheader:\n  class: sdk-atlas-bot-images\n  pin: true\n  changes: ${normalizedHeaders(raw, context).length - 1}\n  promptChanges: ${prompts.length - 1}\n`)
    } else {
      expect(normalizeSessionSnapshots([raw], context)).toEqual(normalizeSessionSnapshots([fixture ?? ''], { cwd: '{{cwd}}', sessionIds: ['{{session:1}}'] }))
      expect(promptText).toBe(await readFile(join(dir, 'system-prompt.expected.md'), 'utf8'))
      expect(schemaText).toBe(await readFile(join(dir, 'tool-schemas.expected.json'), 'utf8'))
    }
  } finally {
    try { await harness?.close() }
    finally {
      try { await peer.close() }
      finally { await rm(cwd, { recursive: true, force: true }) }
    }
  }
})
