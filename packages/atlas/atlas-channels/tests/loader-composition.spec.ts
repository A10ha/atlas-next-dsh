import { createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket, { WebSocketServer, type RawData } from 'ws'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import * as AskUser from '@deepseek-ai/dsh-tool-ask-user'
import type { AskUserQuestionRequestEvent } from '@deepseek-ai/dsh-user-questions/types'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ApprovalRequestEvent } from '@deepseek-ai/dsh-user-approval/types'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { decryptWecom, encryptWecom, wecomSignature, objectOf } from '../src/protocol.ts'
import { channelNodeSchema, channelStateSchema } from '../src/schema.ts'
import type { ChannelRouteId } from '../src/types.ts'
import { nodeFixture, openHarness } from './harness.ts'
const resources: Array<() => Promise<void>> = []
afterEach(async () => { for (const dispose of resources.splice(0).reverse())
  await dispose() })
const seed = Buffer.from('synthetic-secret'.repeat(3)).subarray(0, 32)
const privateKey = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8',
})
const publicKey = createPublicKey(privateKey).export({
  format: 'der', type: 'spki',
}).subarray(-32).toString('hex')
function websocketText(data: RawData): string {
  const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data
  return bytes.toString('utf8')
}
async function protocolServer() {
  const sent: Array<Record<string, unknown>> = []
  let updates: unknown[] = []
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        if (!Buffer.isBuffer(chunk)) throw new Error('Expected a Buffer from the HTTP stream')
        chunks.push(chunk)
      }
      const text = Buffer.concat(chunks).toString()
      const body = text === '' ? {} : JSON.parse(text) as Record<string, unknown>
      let result: object = {}
      if (request.url === '/app/getAppAccessToken')
        result = {
          access_token: 'synthetic-access-token', expires_in: 3600,
        }
      else if (request.url === '/gateway/bot')
        result = {
          url: `ws://127.0.0.1:${(server.address() as {
            port: number
          }).port}/gateway`,
        }
      else if (request.url === '/ilink/bot/getupdates') {
        result = {
          msgs: updates, get_updates_buf: 'cursor-1',
        }
        updates = []
      }
      else if (request.url === '/ilink/bot/sendmessage') {
        sent.push(body)
        result = {
          ret: 0, message_id: 'wx-receipt',
        }
      }
      else if (request.url?.endsWith('/messages')) {
        sent.push(body)
        result = {
          id: `qq-receipt-${sent.length}`,
        }
      }
      response.writeHead(200, {
        'content-type': 'application/json',
      })
      response.end(JSON.stringify(result))
    })().catch((error: unknown) => {
      response.destroy(new Error('Synthetic channel platform request failed', { cause: error }))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string')
    throw new Error('address-missing')
  const sockets = new WebSocketServer({
    server, path: '/gateway',
  })
  sockets.on('connection', (socket) => {
    socket.send(JSON.stringify({
      op: 10, d: {
        heartbeat_interval: 200,
      },
    }))
    socket.on('message', (data) => { const message = JSON.parse(websocketText(data)) as {
      op: number
    }; if (message.op === 2)
      socket.send(JSON.stringify({
        op: 0, t: 'READY', s: 1, d: {
          session_id: 'gateway-session',
        },
      })); if (message.op === 1)
      socket.send(JSON.stringify({
        op: 11,
      })) })
  })
  resources.push(async () => {
    for (const socket of sockets.clients)
      socket.terminate()
    await new Promise<void>((resolve) =>{  sockets.close(() =>{  resolve() }) })
    await new Promise<void>(resolve => server.close(() =>{  resolve() }))
  })
  return {
    origin: `http://127.0.0.1:${address.port}`, sent, sockets, setUpdates(value: unknown[]) { updates = value },
  }
}
async function qqCallback(url: string, id: string, payload: object, timestamp = String(Math.floor(Date.now() / 1000))) {
  const body = JSON.stringify(payload)
  const signature = sign(null, Buffer.concat([Buffer.from(timestamp), Buffer.from(body)]), privateKey).toString('hex')
  return fetch(url + '/atlas/channels/callback/' + id, {
    method: 'POST', headers: {
      'content-type': 'application/json', 'x-signature-timestamp': timestamp, 'x-signature-ed25519': signature,
    }, body,
  })
}
async function mount(adapter: MockAdapter, root?: string) {
  const harness = await openHarness(adapter, root)
  resources.push(() => harness.close())
  return harness
}
async function wecomCallback(url: string, id: string, key: string, payload: object) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const nonce = 'synthetic-nonce'
  const encrypted = encryptWecom(key, JSON.stringify(payload), 'synthetic-corp')
  const response = await fetch(`${url}/atlas/channels/callback/${id}?timestamp=${timestamp}&nonce=${nonce}&msg_signature=${wecomSignature('synthetic-token', timestamp, nonce, encrypted)}`, {
    method: 'POST', headers: {
      'content-type': 'application/json',
    }, body: JSON.stringify({
      encrypt: encrypted,
    }),
  })
  expect(response.status).toBe(200)
  const body = await response.json() as {
    encrypt: string
  }
  return JSON.parse(decryptWecom(key, body.encrypt, 'synthetic-corp')) as {
    stream: {
      id: string
      finish: boolean
      content: string
    }
  }
}
function permissionAction(ctx: Context, form = false) {
  const effect = vi.fn()
  ctx.tools.register(defineTool({
    name: 'permission_action', description: 'Request approval before a synthetic action', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      if (exec.agent === undefined) throw new Error('agent-missing')
      let outcome: string
      if (form) {
        const answer = await ctx.userQuestions.ask({ agent: exec.agent, signal: exec.signal, questions: [{
          id: 'permission', question: '允许本次操作？', detail: '仅执行测试操作。',
          options: [{ label: 'Allow' }, { label: 'Reject' }], intent: { kind: 'approval', approve: 'Allow', reject: 'Reject' },
        }] })
        outcome = answer.answers[0]?.selected[0] === 'Allow' ? 'allowed-once' : 'rejected'
      }
      else outcome = await ctx.approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, signal: exec.signal })
      if (outcome === 'allowed-once') effect()
      return outcome
    },
  }))
  return effect
}
describe('Atlas channels through Loader, DSH and real protocol services', () => {
  it.each([
    { mode: 'legacy' as const },
    { mode: 'timed' as const, timeout: 120 },
    { mode: 'timed' as const, timeout: -1 },
  ])('returns Bot questions as chat replies without waiting for a desktop answer ($mode, $timeout)', async (config) => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([
      () => toolCallResponse('bot-question', 'ask_user_question', {
        questions: [{ id: 'format', question: '选择输出格式', options: [{ label: '摘要' }, { label: '完整' }] }],
      }),
      textResponse('选择输出格式：1. 摘要；2. 完整。请直接回复选项。'),
      textResponse('已选择摘要。'),
    ])
    const h = await mount(adapter)
    await h.ctx.plugin(AskUser, config)
    const desktop = vi.fn((request: AskUserQuestionRequestEvent) => new Promise<never>((_resolve, reject) => {
      request.signal?.addEventListener('abort', () => { reject(new Error('cancelled')) }, { once: true })
    }))
    const releaseDesktop = h.ctx.on('user-questions/request', desktop)
    const node = nodeFixture(h.root, 'questions', platform.origin, { publicKey, toolAllow: null })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'question', author: { id: 'user' }, content: '生成报告' } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(desktop).not.toHaveBeenCalled()
    expect(platform.sent[0]).toMatchObject({ content: '选择输出格式：1. 摘要；2. 完整。请直接回复选项。' })
    expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('Interactive forms are unavailable in this Bot conversation')
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'answer', author: { id: 'user' }, content: '1' } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[1]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(platform.sent[1]).toMatchObject({ content: '已选择摘要。' })
    expect(h.ctx.atlasChannels.catalog().bindings).toHaveLength(1)
    expect(JSON.stringify(adapter.requests[0])).toContain('The user is talking to you through a Bot')
    const binding = h.ctx.atlasChannels.catalog().bindings[0]!
    await h.ctx.atlasChannels.takeover(binding.key, 'desktop')
    releaseDesktop()
    const answer = { answers: [{ id: 'desktop', selected: [], custom: '桌面输入' }] }
    const desktopAnswer = vi.fn(async () => answer)
    h.ctx.on('user-questions/request', desktopAnswer)
    await expect(h.ctx.userQuestions.ask({ agent: h.ctx.agents.get(binding.sessionId)!, questions: [{ id: 'desktop', question: '桌面问题' }] })).resolves.toEqual(answer)
    expect(desktopAnswer).toHaveBeenCalledOnce()
  })

  it.each(['确认', '拒绝'])('answers a Bot permission request with %s from the original platform user', async (decision) => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([
      () => toolCallResponse('bot-approval', 'permission_action', {}), textResponse('Bot 审批已处理。'),
      () => toolCallResponse('desktop-approval', 'permission_action', {}), textResponse('桌面操作完成。'),
    ])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const desktop = vi.fn((request: ApprovalRequestEvent) => new Promise<never>((_resolve, reject) => {
      request.signal?.addEventListener('abort', () => { reject(new Error('cancelled')) }, { once: true })
    }))
    const releaseDesktop = h.ctx.on('approval/request', desktop)
    const node = nodeFixture(h.root, 'approvals', platform.origin, { publicKey, toolAllow: null, maxInflight: 1 })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'permission', group_openid: 'approval-group', author: { id: 'user' }, content: '执行需要额外权限的操作' } })
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(1) }, { timeout: 10000 })
    const prompt = String(platform.sent[0]?.content)
    expect(prompt).toContain('确认 ')
    const token = /确认 ([\da-f-]{36})/u.exec(prompt)?.[1]
    expect(token).toBeDefined()
    expect(effect).not.toHaveBeenCalled()
    expect(desktop).not.toHaveBeenCalled()
    const settlements: string[][] = []
    h.ctx.on('domain/changed', (change) => {
      if (change.domain !== 'atlas_channels') return
      const deliveries = h.ctx.atlasChannels.catalog().deliveries
      if (deliveries[0]?.status === 'delivered') settlements.push(deliveries.map(item => item.status))
    })
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'answer-permission', group_openid: 'approval-group', author: { id: 'user' }, content: `${decision} ${token}` } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(desktop).not.toHaveBeenCalled()
    expect(effect).toHaveBeenCalledTimes(decision === '确认' ? 1 : 0)
    const binding = h.ctx.atlasChannels.catalog().bindings[0]!
    const agent = h.ctx.agents.get(binding.sessionId)!
    expect(agent.session.snapshotEvents().find(event => event.type === 'approval/decided')?.data).toMatchObject({ outcome: decision === '确认' ? 'allowed-once' : 'rejected' })
    expect(platform.sent[1]).toMatchObject({ content: 'Bot 审批已处理。', msg_id: 'answer-permission' })
    expect(settlements.length).toBeGreaterThan(0)
    expect(settlements.every(statuses => statuses.every(status => status === 'delivered'))).toBe(true)
    await h.ctx.atlasChannels.takeover(binding.key, 'desktop')
    releaseDesktop()
    const desktopAnswer = vi.fn(async () => 'allowed-once' as const)
    h.ctx.on('approval/request', desktopAnswer)
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '继续操作' }] }))
    await agent.whenIdle()
    expect(desktopAnswer).toHaveBeenCalledOnce()
    expect(effect).toHaveBeenCalledTimes(decision === '确认' ? 2 : 1)
    expect(JSON.stringify(adapter.requests[2])).not.toContain('The user is talking to you through a Bot')
    expect(platform.sent).toHaveLength(2)
  })

  it('keeps approval replies authenticated, deduplicated and separate from the model Inbox', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([() => toolCallResponse('once', 'permission_action', {}), textResponse('完成')])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const node = nodeFixture(h.root, 'identity-approval', platform.origin, { publicKey, toolAllow: null, maxInflight: 1 })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    const payload = (id: string, text: string, sender = 'owner', group = 'room') => ({ op: 0, d: { id, group_openid: group, author: { id: sender }, content: text } })
    await qqCallback(h.url, node.id, payload('begin', '执行'))
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(1) }, { timeout: 10000 })
    const token = /确认 ([\da-f-]{36})/u.exec(String(platform.sent[0]?.content))?.[1]
    expect(token).toBeDefined()
    for (const [id, sender, group, text] of [
      ['wrong-sender', 'other', 'room', `确认 ${token}`], ['wrong-room', 'owner', 'other', `确认 ${token}`],
      ['no-token', 'owner', 'room', '确认'],
    ]) {
      await qqCallback(h.url, node.id, payload(id!, text!, sender, group))
      await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === id)?.status).toBe('delivered') }, { timeout: 10000 })
      expect(effect).not.toHaveBeenCalled()
    }
    const approval = payload('valid', `确认 ${token}`)
    await Promise.all([qqCallback(h.url, node.id, approval), qqCallback(h.url, node.id, approval)])
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(effect).toHaveBeenCalledOnce()
    expect(adapter.requests).toHaveLength(2)
    expect(JSON.stringify(adapter.requests)).not.toContain(`确认 ${token}`)
    await qqCallback(h.url, node.id, payload('stale', `确认 ${token}`))
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries.at(-1)?.status).toBe('delivered') }, { timeout: 10000 })
    expect(adapter.requests).toHaveLength(2)
    expect(effect).toHaveBeenCalledOnce()
  })

  it.each(['cancel', 'paused', 'stopped'])('withdraws a pending Bot permission on %s', async (action) => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([() => toolCallResponse('cancel-approval', 'permission_action', {})])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const node = nodeFixture(h.root, 'withdraw-approval', platform.origin, { publicKey, toolAllow: null })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'withdraw', author: { id: 'owner' }, content: '执行' } })
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(1) }, { timeout: 10000 })
    const delivery = h.ctx.atlasChannels.catalog().deliveries[0]!
    if (action === 'cancel') await h.ctx.atlasChannels.cancel(delivery.id)
    else await h.ctx.atlasChannels.control(node.id, action === 'paused' ? 'paused' : 'stopped')
    expect(effect).not.toHaveBeenCalled()
    expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('cancelled')
    const agent = h.ctx.agents.get(delivery.sessionId!)!
    expect(agent.status).toBe('idle')
    expect(agent.session.snapshotEvents().find(event => event.type === 'approval/decided')?.data).toMatchObject({ outcome: 'cancelled' })
  })

  it('drains a pending approval before closing the channel storage on plugin unload', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([() => toolCallResponse('unload-approval', 'permission_action', {})])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const node = nodeFixture(h.root, 'unload-approval', platform.origin, { publicKey, toolAllow: null })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'unload', author: { id: 'owner' }, content: '执行' } })
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(1) }, { timeout: 10000 })
    const delivery = h.ctx.atlasChannels.catalog().deliveries[0]!
    const agent = h.ctx.agents.get(delivery.sessionId!)!
    const fiber = [...h.ctx.loader.entries()].find(entry => entry.options.name === 'channels')?.fiber
    expect(fiber).toBeDefined()
    await fiber!.dispose()
    expect(h.ctx.get('atlasChannels')).toBeUndefined()
    expect(effect).not.toHaveBeenCalled()
    expect(agent.session.snapshotEvents().find(event => event.type === 'approval/decided')?.data).toMatchObject({ outcome: 'cancelled' })
    const token = /确认 ([\da-f-]{36})/u.exec(String(platform.sent[0]?.content))?.[1]
    expect((await qqCallback(h.url, node.id, { op: 0, d: { id: 'late', author: { id: 'owner' }, content: `确认 ${token}` } })).status).toBe(404)
  })

  it('routes a runtime-owned child approval to its parent Bot without a desktop prompt', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([
      () => toolCallResponse('delegate', 'delegate_permission', {}),
      () => toolCallResponse('child-permission', 'permission_action', {}), textResponse('子任务完成'), textResponse('Bot 委派完成'),
    ])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const desktop = vi.fn(async (_request: ApprovalRequestEvent) => 'rejected' as const)
    h.ctx.on('approval/request', desktop)
    h.ctx.tools.register(defineTool({
      name: 'delegate_permission', description: 'Delegate a synthetic permission action', parameters: {},
      output: { schema: { type: 'null' }, render: () => [] },
      async execute(_args, exec) {
        if (exec.agent === undefined) throw new Error('agent-missing')
        const child = await exec.agent.ctx.agents.create({ sessionId: brandString<SessionId>('approval-child'), parentAgent: exec.agent, agentOptions: { provider: 'fixture', model: 'controlled' } })
        try {
          child.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '执行子任务' }] }))
          await child.agent.whenIdle()
          return null
        }
        finally { await child.dispose() }
      },
    }))
    const node = nodeFixture(h.root, 'child-approval', platform.origin, { publicKey, toolAllow: null })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'child-start', author: { id: 'owner' }, content: '执行' } })
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(1) }, { timeout: 10000 })
    const prompt = String(platform.sent[0]?.content)
    const token = /确认 ([\da-f-]{36})/u.exec(prompt)?.[1]
    expect(token).toBeDefined()
    expect(prompt).toContain('参数：{}')
    expect(effect).not.toHaveBeenCalled()
    const desktopAdapter = new MockAdapter([() => toolCallResponse('desktop-independent', 'permission_action', {}), textResponse('桌面决定完成')])
    h.ctx.effect(() => h.ctx.llm.registerAdapter(['desktop-fixture'], desktopAdapter))
    const independent = await h.ctx.agents.create({ sessionId: brandString<SessionId>('approval-desktop'), agentOptions: { provider: 'desktop-fixture', model: 'controlled' } })
    resources.push(() => independent.dispose())
    independent.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '独立桌面操作' }] }))
    await independent.agent.whenIdle()
    expect(desktop).toHaveBeenCalledOnce()
    expect(desktop.mock.calls[0]?.[0]?.agent).toBe(independent.agent)
    expect(effect).not.toHaveBeenCalled()
    desktop.mockClear()
    await qqCallback(h.url, node.id, { op: 0, d: { id: 'child-confirm', author: { id: 'owner' }, content: `确认 ${token}` } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(effect).toHaveBeenCalledOnce()
    expect(desktop).not.toHaveBeenCalled()
    expect(platform.sent[1]).toMatchObject({ content: 'Bot 委派完成' })
  })

  it.each([false, true])('completes WeCom approval through encrypted stream refreshes (form=%s)', async (form) => {
    const adapter = new MockAdapter([() => toolCallResponse('wecom-approval', 'permission_action', {}), textResponse('企业微信审批完成')])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx, form)
    const node = nodeFixture(h.root, 'approval-wecom', h.url, { platform: 'wecom_ai_bot', toolAllow: null, maxInflight: 1 })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    const key = randomBytes(32).toString('base64').replace(/=$/, '')
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { token: 'synthetic-token', aes_key: key }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    const original = await wecomCallback(h.url, node.id, key, { msgid: 'approval-start', userid: 'employee', conversation_id: 'room', msgtype: 'text', text: { content: '执行' } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[0]?.response).toContain('确认 ') }, { timeout: 10000 })
    const prompt = await wecomCallback(h.url, node.id, key, { msgtype: 'stream', stream: { id: original.stream.id } })
    expect(prompt.stream.finish).toBe(true)
    expect(effect).not.toHaveBeenCalled()
    const token = /确认 ([\da-f-]{36})/u.exec(prompt.stream.content)?.[1]
    expect(token).toBeDefined()
    const invalid = await wecomCallback(h.url, node.id, key, { msgid: 'approval-invalid', userid: 'employee', conversation_id: 'room', msgtype: 'text', text: { content: '确认' } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[1]?.response).toContain('审批编号已失效') }, { timeout: 10000 })
    const correction = await wecomCallback(h.url, node.id, key, { msgtype: 'stream', stream: { id: invalid.stream.id } })
    expect(correction.stream.finish).toBe(true)
    expect(correction.stream.content).toContain('审批编号已失效')
    expect(effect).not.toHaveBeenCalled()
    const answer = await wecomCallback(h.url, node.id, key, { msgid: 'approval-answer', userid: 'employee', conversation_id: 'room', msgtype: 'text', text: { content: `确认 ${token}` } })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries[2]?.status).toBe('delivering') }, { timeout: 10000 })
    const final = await wecomCallback(h.url, node.id, key, { msgtype: 'stream', stream: { id: answer.stream.id } })
    expect(final.stream).toMatchObject({ finish: true, content: '企业微信审批完成' })
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries.every(item => item.status === 'delivered')).toBe(true) }, { timeout: 10000 })
    expect(effect).toHaveBeenCalledOnce()
    expect(adapter.requests).toHaveLength(2)
  })

  it('completes Weixin permission replies through native polling and refreshed message context', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([() => toolCallResponse('wx-approval', 'permission_action', {}), textResponse('微信审批完成')])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const node = nodeFixture(h.root, 'approval-wx', platform.origin, { platform: 'weixin_oc', toolAllow: null, maxInflight: 1 })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { bot_token: 'synthetic-token' }, remove: [] })
    platform.setUpdates([{ message_id: 'wx-start', message_type: 1, from_user_id: 'owner', context_token: 'old-context', item_list: [{ type: 1, text_item: { text: '执行' } }] }])
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(1) }, { timeout: 10000 })
    const token = /确认 ([\da-f-]{36})/u.exec(JSON.stringify(platform.sent[0]))?.[1]
    expect(token).toBeDefined()
    platform.setUpdates([{ message_id: 'wx-answer', message_type: 1, from_user_id: 'owner', context_token: 'new-context', item_list: [{ type: 1, text_item: { text: `确认 ${token}` } }] }])
    await vi.waitFor(() => { expect(platform.sent).toHaveLength(2) }, { timeout: 10000 })
    expect(platform.sent[1]).toMatchObject({ msg: { context_token: 'new-context', item_list: [{ text_item: { text: '微信审批完成' } }] } })
    expect(effect).toHaveBeenCalledOnce()
  })

  it('completes ABP approvals with prompt receipts and the confirmation message trace', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([() => toolCallResponse('abp-approval', 'permission_action', {}), textResponse('ABP approval complete')])
    const h = await mount(adapter)
    const effect = permissionAction(h.ctx)
    const node = nodeFixture(h.root, 'approval-abp', platform.origin, { transport: 'abp', toolAllow: null, maxInflight: 1 })
    await h.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await h.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { abp_token: 'synthetic-token' }, remove: [] })
    await h.ctx.atlasChannels.control(node.id, 'running')
    resources.push(async () => { await h.ctx.atlasChannels.control(node.id, 'stopped') })
    const socket = new WebSocket(h.url.replace('http:', 'ws:') + '/atlas/channels/abp/' + node.id, { headers: { authorization: 'Bearer synthetic-token' } })
    resources.push(async () => { socket.terminate() })
    await once(socket, 'open')
    const frames: Array<Record<string, unknown>> = []
    socket.on('message', data => frames.push(JSON.parse(websocketText(data)) as Record<string, unknown>))
    const envelope = (type: string, trace: string, payload: object) => ({
      version: 'abp/1.0', type, message_id: `${type}-${trace}`, trace_id: trace, timestamp: new Date().toISOString(),
      source: 'synthetic.adapter', target: node.id, payload, requires_ack: true,
      session: { session_id: 'room', platform: node.platform, platform_instance_id: node.id, conversation_mode: 'private', user_id: 'owner' },
    })
    socket.send(JSON.stringify(envelope('hello', 'hello', {})))
    await vi.waitFor(() => { expect(frames.some(frame => frame.type === 'hello_ack')).toBe(true) }, { timeout: 10000 })
    socket.send(JSON.stringify(envelope('event.message', 'original', { message: { text: '执行' }, sender: { user_id: 'owner' } })))
    await vi.waitFor(() => { expect(frames.filter(frame => frame.type === 'result.final')).toHaveLength(1) }, { timeout: 10000 })
    const prompt = frames.find(frame => frame.type === 'result.final')!
    const token = /确认 ([\da-f-]{36})/u.exec(JSON.stringify(prompt))?.[1]
    expect(token).toBeDefined()
    expect(effect).not.toHaveBeenCalled()
    socket.send(JSON.stringify(envelope('ack', 'original', { accepted: true, receipt: 'prompt-platform-receipt' })))
    socket.send(JSON.stringify(envelope('event.message', 'confirmation', { message: { text: `确认 ${token}` }, sender: { user_id: 'owner' } })))
    await vi.waitFor(() => { expect(frames.filter(frame => frame.type === 'result.final')).toHaveLength(2) }, { timeout: 10000 })
    const final = frames.filter(frame => frame.type === 'result.final')[1]!
    expect(final).toMatchObject({ trace_id: 'confirmation', payload: { reply_parts: [{ text: 'ABP approval complete' }] } })
    expect(effect).toHaveBeenCalledOnce()
    socket.send(JSON.stringify(envelope('ack', 'confirmation', { accepted: true, receipt: 'result-platform-receipt' })))
    await vi.waitFor(() => { expect(h.ctx.atlasChannels.catalog().deliveries.every(item => item.status === 'delivered')).toBe(true) }, { timeout: 10000 })
  })

  it('accepts legacy workspace configuration and rejects incomplete or malformed scope input', () => {
    const node = nodeFixture('/synthetic', 'scope-input', 'https://example.invalid')
    expect(channelNodeSchema.parse(node).globalWorkspace).toBe(false)
    expect(channelNodeSchema.safeParse({ ...node, cwd: '' }).success).toBe(false)
    expect(channelNodeSchema.safeParse({ ...node, globalWorkspace: true, cwd: '' }).success).toBe(true)
    expect(channelNodeSchema.safeParse({ ...node, globalWorkspace: 'global' }).success).toBe(false)
  })

  it('restores a Weixin connection across restarts while retaining paused replies and an explicit stop', async () => {
    const platform = await protocolServer()
    let current = await mount(new MockAdapter([]))
    const node = nodeFixture(current.root, 'weixin-restart', platform.origin, { platform: 'weixin_oc' })
    expect(await current.ctx.atlasChannels.putNode({ node, ifRevision: null })).toMatchObject({ ok: true })
    expect(await current.ctx.atlasChannels.putCredentials({
      nodeId: node.id, values: { bot_token: 'synthetic-bot-token' }, remove: [],
    })).toMatchObject({ ok: true })
    expect(await current.ctx.atlasChannels.control(node.id, 'running')).toMatchObject({ ok: true })
    const connection = () => current.ctx.atlasChannels.catalog().statuses.find(item => item.id === node.id)
    const ready = () => vi.waitFor(() => { expect(connection()).toMatchObject({ state: 'ready', connected: true }) }, { timeout: 10_000 })
    const restart = async (adapter: MockAdapter) => {
      await current.close(false)
      resources.pop()
      current = await mount(adapter, current.root)
    }
    const message = (id: string) => ({
      message_id: id, from_user_id: 'synthetic-weixin-user', context_token: 'synthetic-context',
      item_list: [{ type: 1, text_item: { text: id } }],
    })
    await ready()
    const running = new MockAdapter([textResponse('reply after restart')])
    await restart(running)
    await ready()
    expect(current.ctx.atlasChannels.catalog().nodes[0]).toMatchObject({ desired: 'running', autostart: false })
    platform.setUpdates([message('after running restart')])
    await vi.waitFor(() => {
      expect(current.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered')
    }, { timeout: 10_000 })
    expect(platform.sent).toHaveLength(1)
    expect(running.requests).toHaveLength(1)
    expect(await current.ctx.atlasChannels.control(node.id, 'paused')).toMatchObject({ ok: true })
    const paused = new MockAdapter([])
    await restart(paused)
    await ready()
    expect(current.ctx.atlasChannels.catalog().nodes[0]?.desired).toBe('paused')
    platform.setUpdates([message('after paused restart')])
    await vi.waitFor(() => {
      expect(current.ctx.atlasChannels.catalog().deliveries.at(-1)).toMatchObject({ status: 'desktop', error: 'reply-paused' })
    }, { timeout: 10_000 })
    expect(paused.requests).toHaveLength(0)
    expect(platform.sent).toHaveLength(1)
    expect(await current.ctx.atlasChannels.control(node.id, 'stopped')).toMatchObject({ ok: true })
    await restart(new MockAdapter([]))
    expect(connection()).toMatchObject({ state: 'stopped', connected: false })
  }, 40_000)

  it('saves global scope read-only, starts a fresh identity and preserves it across restart', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('workspace reply'), textResponse('global reply')])
    const first = await mount(adapter)
    const node = nodeFixture(homedir(), 'global-bot', platform.origin, { publicKey })
    expect(await first.ctx.atlasChannels.putNode({ node, ifRevision: null })).toMatchObject({ ok: true })
    expect(first.ctx.atlasChannels.catalog().nodes[0]?.globalWorkspace).toBe(false)
    await first.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: 'synthetic-secret' }, remove: [] })
    await first.ctx.atlasChannels.control(node.id, 'running')
    const event = (id: string) => ({ op: 0, d: { id, author: { id: 'global-user' }, content: id } })
    await qqCallback(first.url, node.id, event('workspace'))
    await vi.waitFor(() => { expect(first.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    const previousId = first.ctx.atlasChannels.catalog().bindings[0]!.sessionId
    const current = first.ctx.atlasChannels.catalog().nodes[0]!
    expect(await first.ctx.atlasChannels.putNode({ node: { ...current, globalWorkspace: true, cwd: '', permissionPreset: 'danger-full-access' }, ifRevision: current.revision })).toMatchObject({ ok: true })
    expect(first.ctx.atlasChannels.catalog().nodes[0]).toMatchObject({ globalWorkspace: true, cwd: homedir(), permissionPreset: 'read-only' })
    await qqCallback(first.url, node.id, event('global'))
    await vi.waitFor(() => { expect(first.ctx.atlasChannels.catalog().deliveries[1]?.status).toBe('delivered') }, { timeout: 10000 })
    const sessionId = first.ctx.atlasChannels.catalog().bindings[0]!.sessionId
    expect(sessionId).not.toBe(previousId)
    const agent = first.ctx.agents.get(sessionId)!
    expect(agent.session.header.cwd).toBe(homedir())
    expect(first.ctx.permissionPresets.current(agent.session)).toBe('read-only')
    expect(JSON.stringify(adapter.requests[1])).toContain('global read-only workspace')
    await first.close(false)
    resources.pop()
    const resumedAdapter = new MockAdapter([textResponse('resumed global reply')])
    const second = await mount(resumedAdapter, first.root)
    expect(second.ctx.atlasChannels.catalog().nodes[0]).toMatchObject({ globalWorkspace: true, permissionPreset: 'read-only' })
    await second.ctx.atlasChannels.control(node.id, 'running')
    await qqCallback(second.url, node.id, event('resumed'))
    await vi.waitFor(() => { expect(second.ctx.atlasChannels.catalog().deliveries[2]?.status).toBe('delivered') }, { timeout: 10000 })
    expect(second.ctx.atlasChannels.catalog().bindings[0]?.sessionId).toBe(sessionId)
    expect(second.ctx.permissionPresets.current(second.ctx.agents.get(sessionId)!.session)).toBe('read-only')
    expect(JSON.stringify(resumedAdapter.requests[0])).toContain('global read-only workspace')
  })

  it('recovers a Bot input once after restart and keeps its output out of the next delivery', async () => {
    const platform = await protocolServer()
    const offline = new MockAdapter([])
    const first = await mount(offline)
    const node = nodeFixture(first.root, 'recover-inbox', platform.origin, { publicKey, toolAllow: null })
    await first.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await first.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: seed.toString() }, remove: [] })
    await first.ctx.atlasChannels.control(node.id, 'running')
    const payload = (id: string) => ({ op: 0, t: 'GROUP_AT_MESSAGE_CREATE',
      d: { id, group_openid: 'recovery-room', author: { id }, content: id } })
    first.ctx.on('agent/pre-step', () => { throw new Error('pre-step unavailable') })
    await Promise.all([qqCallback(first.url, node.id, payload('first')), qqCallback(first.url, node.id, payload('first'))])
    await vi.waitFor(() => { expect(first.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('failed') }, { timeout: 10_000 })
    const binding = first.ctx.atlasChannels.catalog().bindings[0]!
    const original = first.ctx.agents.get(binding.sessionId)!
    expect(original.inbox.nextTurn).toHaveLength(1)
    expect(offline.requests).toHaveLength(0)
    await first.close(false)
    resources.pop()

    const second = await mount(new MockAdapter([
      () => toolCallResponse('one-effect', 'count_recovery', {}), textResponse('old reply'), textResponse('new reply'),
    ]), first.root)
    let effects = 0
    let approval: string | undefined
    second.ctx.effect(() => second.ctx.tools.register(defineTool({
      name: 'count_recovery', description: 'Count recovered calls', parameters: {},
      output: { schema: { type: 'number' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
      async execute(_args, exec) {
        if (!exec.agent) throw new Error('agent-missing')
        effects++
        approval = await second.ctx.approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, signal: exec.signal })
        return effects
      },
    })))
    await second.ctx.atlasChannels.control(node.id, 'running')
    await qqCallback(second.url, node.id, payload('first'))
    await qqCallback(second.url, node.id, payload('second'))
    await vi.waitFor(() => { expect(second.ctx.atlasChannels.catalog().deliveries.at(-1)?.status).toBe('delivered') }, { timeout: 10_000 })
    await qqCallback(second.url, node.id, payload('first'))
    const events = second.ctx.agents.get(binding.sessionId)!.session.snapshotEvents()
    expect(events.flatMap(e => e.type === 'user/message' && e.data.source.kind === 'atlas-channel' ? [e.data.source.sender] : [])).toEqual(['first', 'second'])
    expect(effects).toBe(1)
    expect(approval).toBe('unavailable')
    expect(events.filter(e => e.type === 'tool/call')).toHaveLength(1)
    expect(platform.sent).toMatchObject([{ content: 'new reply', msg_id: 'second' }])
    expect(second.ctx.atlasChannels.catalog().deliveries.map(d => d.status)).toEqual(['failed', 'delivered'])
  })

  it('authenticates QQ callbacks, executes one DSH turn, persists dedup and resumes the same identity', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('first reply')])
    const first = await mount(adapter)
    const node = nodeFixture(first.root, 'qq-webhook', platform.origin, {
      publicKey,
    })
    expect(await first.ctx.atlasChannels.putNode({
      node, ifRevision: null,
    })).toEqual({
      ok: true, code: 'committed',
    })
    await first.ctx.atlasChannels.putCredentials({
      nodeId: node.id, values: {
        secret: seed.toString(),
      }, remove: [],
    })
    await first.ctx.atlasChannels.control(node.id, 'running')
    const payload = {
      op: 0, t: 'GROUP_AT_MESSAGE_CREATE', d: {
        id: 'event-1', group_openid: 'group-1', author: {
          id: 'user-1',
        }, content: 'remember this new message',
      },
    }
    expect((await qqCallback(first.url, node.id, payload)).status).toBe(200)
    await vi.waitFor(() =>{  expect(first.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(platform.sent).toHaveLength(1)
    expect(platform.sent[0]).toMatchObject({
      content: 'first reply', msg_id: 'event-1',
    })
    const binding = first.ctx.atlasChannels.catalog().bindings[0]
    expect(binding).toBeDefined()
    if (!binding)
      throw new Error('binding-missing')
    expect((await qqCallback(first.url, node.id, payload)).status).toBe(200)
    expect(adapter.requests).toHaveLength(1)
    expect((await qqCallback(first.url, node.id, payload, '1')).status).toBe(401)
    await first.ctx.sessions.flush(first.ctx.agents.get(binding.sessionId)!.session)
    const persisted = await first.ctx.sessionPersistence.open(binding.sessionId, 'read')
    const recorded = await persisted.read()
    await persisted.close()
    expect(recorded.events.find(event => event.type === 'user/message')?.data).toMatchObject({
      source: {
        kind: 'atlas-channel', nodeId: node.id, conversation: 'group:group-1',
      },
    })
    expect(JSON.stringify(first.ctx.atlasChannels.catalog())).not.toContain('synthetic-access-token')
    await first.close(false)
    resources.pop()
    const secondAdapter = new MockAdapter([textResponse('second reply')])
    const second = await mount(secondAdapter, first.root)
    await second.ctx.atlasChannels.control(node.id, 'running')
    expect((await qqCallback(second.url, node.id, payload)).status).toBe(200)
    expect(secondAdapter.requests).toHaveLength(0)
    expect((await qqCallback(second.url, node.id, {
      ...payload, d: {
        ...payload.d, id: 'event-2', content: 'follow up',
      },
    })).status).toBe(200)
    await vi.waitFor(() =>{  expect(second.ctx.atlasChannels.catalog().deliveries.at(-1)?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(second.ctx.atlasChannels.catalog().bindings[0]?.sessionId).toBe(binding.sessionId)
    expect(JSON.stringify(secondAdapter.requests[0]?.messages)).toContain('first reply')
    expect(platform.sent).toHaveLength(2)
    const fiber = [...second.ctx.loader.entries()].find(entry => entry.options.name === 'channels')?.fiber
    if (!fiber)
      throw new Error('channel-fiber-missing')
    await fiber.dispose()
    expect(second.ctx.get('atlasChannels')).toBeUndefined()
    expect((await qqCallback(second.url, node.id, payload)).status).toBe(404)
  })
  it('streams WeCom encrypted callbacks and records delivery only after the completed HTTP reply', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('企业微信回复')])
    const harness = await mount(adapter)
    const node = nodeFixture(harness.root, 'wecom', platform.origin, {
      platform: 'wecom_ai_bot',
    })
    await harness.ctx.atlasChannels.putNode({
      node, ifRevision: null,
    })
    const key = randomBytes(32).toString('base64').replace(/=$/, '')
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: node.id, values: {
        token: 'synthetic-token', aes_key: key,
      }, remove: [],
    })
    await harness.ctx.atlasChannels.control(node.id, 'running')
    expect(harness.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'waiting-callback', connected: false })
    expect(await harness.ctx.atlasChannels.testConnection(node.id)).toEqual({ ok: true, code: 'callback-credentials-present' })
    const initial = await wecomCallback(harness.url, node.id, key, {
      msgid: 'wecom-1', userid: 'employee', conversation_id: 'corp-conversation', msgtype: 'text', text: {
        content: '你好',
      },
    })
    expect(harness.ctx.atlasChannels.catalog().statuses[0]).toMatchObject({ state: 'ready', connected: true })
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivering') }, { timeout: 10_000 })
    const final = await wecomCallback(harness.url, node.id, key, {
      msgtype: 'stream', stream: {
        id: initial.stream.id,
      },
    })
    expect(final.stream).toEqual({
      id: initial.stream.id, finish: true, content: '企业微信回复',
    })
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(adapter.requests).toHaveLength(1)
    expect(platform.sent).toHaveLength(0)
    expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.receipt).toContain('wecom-callback')
  })
  it('uses the QQ gateway and Weixin polling and sends real HTTP replies', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('gateway reply'), textResponse('微信回复')])
    const harness = await mount(adapter)
    const qq = nodeFixture(harness.root, 'qq-gateway', platform.origin, {
      platform: 'qq_official',
    })
    await harness.ctx.atlasChannels.putNode({
      node: qq, ifRevision: null,
    })
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: qq.id, values: {
        secret: 'synthetic-secret',
      }, remove: [],
    })
    await harness.ctx.atlasChannels.control(qq.id, 'running')
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().statuses.find(item => item.id === qq.id)?.state).toBe('ready') }, { timeout: 10_000 })
    const frame = JSON.stringify({
      op: 0, t: 'C2C_MESSAGE_CREATE', s: 2, d: {
        id: 'qq-gateway-1', author: {
          user_openid: 'qq-user',
        }, content: 'QQ hello',
      },
    })
    for (const socket of platform.sockets.clients)
      socket.send(frame)
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    for (const socket of platform.sockets.clients)
      socket.send(frame)
    const wx = nodeFixture(harness.root, 'weixin', platform.origin, {
      platform: 'weixin_oc',
    })
    await harness.ctx.atlasChannels.putNode({
      node: wx, ifRevision: null,
    })
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: wx.id, values: {
        bot_token: 'synthetic-bot-token',
      }, remove: [],
    })
    platform.setUpdates([{
      message_id: 'wx-1', from_user_id: 'wx-user', context_token: 'private-context-token', item_list: [{
        type: 1, text_item: {
          text: '微信 hello',
        },
      }],
    }])
    await harness.ctx.atlasChannels.control(wx.id, 'running')
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries).toHaveLength(2) }, { timeout: 10_000 })
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[1]?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(platform.sent).toHaveLength(2)
    expect(JSON.stringify(platform.sent[1])).toContain('微信回复')
    expect(JSON.stringify(platform.sent[1])).toContain('private-context-token')
    expect(JSON.stringify(harness.ctx.atlasChannels.catalog())).not.toContain('private-context-token')
    expect(adapter.requests).toHaveLength(2)
    await harness.ctx.atlasChannels.control(wx.id, 'stopped')
    expect(harness.ctx.atlasChannels.catalog().statuses.find(item => item.id === wx.id)?.state).toBe('stopped')
  })
  it('routes by identity and priority, preserves sticky sessions, and desktop takeover never replies to the channel', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('routed reply')])
    const harness = await mount(adapter)
    const source = nodeFixture(harness.root, 'source', platform.origin, {
      publicKey,
    })
    const target = nodeFixture(harness.root, 'target', platform.origin, {
      persona: 'Route-specific persona',
    })
    for (const node of [source, target])
      await harness.ctx.atlasChannels.putNode({
        node, ifRevision: null,
      })
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: source.id, values: {
        secret: 'synthetic-secret',
      }, remove: [],
    })
    await harness.ctx.atlasChannels.control(source.id, 'running')
    await harness.ctx.atlasChannels.control(target.id, 'running')
    await harness.ctx.atlasChannels.putRoute({
      id: 'priority-rule' as ChannelRouteId, sourceNodeId: source.id, targetNodeId: target.id, priority: 10, conversation: 'group:routed', sender: 'sender', pattern: '^route', enabled: true,
    })
    await qqCallback(harness.url, source.id, {
      op: 0, d: {
        id: 'route-1', group_openid: 'routed', author: {
          id: 'sender',
        }, content: 'route this',
      },
    })
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    const binding = harness.ctx.atlasChannels.catalog().bindings[0]
    if (!binding)
      throw new Error('binding-missing')
    expect(binding.targetNodeId).toBe(target.id)
    expect(JSON.stringify(adapter.requests[0])).toContain('Route-specific persona')
    await harness.ctx.atlasChannels.takeover(binding.key, 'desktop')
    await qqCallback(harness.url, source.id, {
      op: 0, d: {
        id: 'route-2', group_openid: 'routed', author: {
          id: 'sender',
        }, content: 'desktop input',
      },
    })
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries.at(-1)?.status).toBe('desktop') }, { timeout: 10_000 })
    expect(platform.sent).toHaveLength(1)
    expect(adapter.requests).toHaveLength(1)
    expect(harness.ctx.agents.get(binding.sessionId)?.inbox.nextTurn).toHaveLength(1)
    expect(harness.ctx.atlasChannels.catalog().bindings[0]?.sessionId).toBe(binding.sessionId)
  })
  it('cancels running DSH work and never sends a partial reply', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter(['hang'])
    const harness = await mount(adapter)
    const node = nodeFixture(harness.root, 'cancel', platform.origin, {
      publicKey,
    })
    await harness.ctx.atlasChannels.putNode({
      node, ifRevision: null,
    })
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: node.id, values: {
        secret: 'synthetic-secret',
      }, remove: [],
    })
    await harness.ctx.atlasChannels.control(node.id, 'running')
    await qqCallback(harness.url, node.id, {
      op: 0, d: {
        id: 'cancel-1', author: {
          id: 'user',
        }, content: 'slow task',
      },
    })
    await vi.waitFor(() =>{  expect(adapter.requests).toHaveLength(1) }, { timeout: 10_000 })
    const delivery = harness.ctx.atlasChannels.catalog().deliveries[0]
    if (!delivery)
      throw new Error('delivery-missing')
    await harness.ctx.atlasChannels.cancel(delivery.id)
    expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('cancelled')
    expect(platform.sent).toHaveLength(0)
    expect(harness.ctx.agents.get(delivery.sessionId!)?.status).toBe('idle')
  })
  it('authenticates ABP 1.0 and accepts only a real adapter receipt, with disconnect outcome unknown', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('ABP reply'), textResponse('uncertain reply')])
    const harness = await mount(adapter)
    const node = nodeFixture(harness.root, 'abp-node', platform.origin, {
      transport: 'abp',
    })
    await harness.ctx.atlasChannels.putNode({
      node, ifRevision: null,
    })
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: node.id, values: {
        abp_token: 'synthetic-abp-secret',
      }, remove: [],
    })
    await harness.ctx.atlasChannels.control(node.id, 'running')
    const wsUrl = harness.url.replace('http:', 'ws:') + '/atlas/channels/abp/' + node.id
    const denied = new WebSocket(wsUrl, {
      headers: {
        authorization: 'Bearer wrong',
      },
    })
    await once(denied, 'error')
    expect(adapter.requests).toHaveLength(0)
    const socket = new WebSocket(wsUrl, {
      headers: {
        authorization: 'Bearer synthetic-abp-secret',
      },
    })
    await once(socket, 'open')
    resources.push(async () => { socket.terminate() })
    const frames: Array<Record<string, unknown>> = []
    socket.on('message', data => frames.push(JSON.parse(websocketText(data)) as Record<string, unknown>))
    const envelope = (type: string, trace: string, payload: object, messageId = trace) => ({
      version: 'abp/1.0', type, message_id: messageId, trace_id: trace, timestamp: new Date().toISOString(), source: 'synthetic.adapter', target: node.id, payload, requires_ack: true, session: {
        session_id: 'abp-conversation', platform: node.platform, platform_instance_id: node.id, conversation_mode: 'private', user_id: 'abp-user',
      },
    })
    socket.send(JSON.stringify(envelope('hello', 'hello', {})))
    await vi.waitFor(() =>{  expect(frames.some(frame => frame.type === 'hello_ack')).toBe(true) }, { timeout: 10_000 })
    socket.send(JSON.stringify(envelope('event.message', 'abp-trace-1', {
      message: {
        text: 'ABP incoming',
      }, sender: {
        user_id: 'abp-user',
      },
    }, 'abp-event-1')))
    await vi.waitFor(() =>{  expect(frames.some(frame => frame.type === 'result.final')).toBe(true) }, { timeout: 10_000 })
    expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivering')
    const result = frames.find(frame => frame.type === 'result.final')
    expect(result?.trace_id).toBe('abp-trace-1')
    const response = await fetch(platform.origin + '/v2/users/abp-user/messages', {
      method: 'POST', headers: {
        'content-type': 'application/json',
      }, body: JSON.stringify({
        content: 'ABP reply',
      }),
    })
    const receipt = await response.json() as {
      id: string
    }
    socket.send(JSON.stringify(envelope('ack', 'abp-trace-1', {
      accepted: true, receipt: receipt.id,
    })))
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(platform.sent).toHaveLength(1)
    socket.send(JSON.stringify(envelope('event.message', 'duplicate-trace', {
      message: {
        text: 'ABP incoming',
      }, sender: {
        user_id: 'abp-user',
      },
    }, 'abp-event-1')))
    await vi.waitFor(() =>{  expect(frames.some(frame => frame.type === 'ack' && frame.trace_id === 'duplicate-trace')).toBe(true) }, { timeout: 10_000 })
    expect(adapter.requests).toHaveLength(1)
    socket.send(JSON.stringify(envelope('event.message', 'abp-trace-2', {
      message: {
        text: 'disconnect before receipt',
      }, sender: {
        user_id: 'abp-user',
      },
    }, 'abp-event-2')))
    await vi.waitFor(() =>{  expect(frames.some(frame => frame.type === 'result.final' && frame.trace_id === 'abp-trace-2')).toBe(true) }, { timeout: 10_000 })
    socket.close()
    await once(socket, 'close')
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries.at(-1)?.status).toBe('unknown') }, { timeout: 10_000 })
    expect(adapter.requests).toHaveLength(2)
  })
  it('enforces atomic max-inflight admission and restores backups stopped without credentials', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter(['hang'])
    const harness = await mount(adapter)
    const node = nodeFixture(harness.root, 'bounded', platform.origin, {
      publicKey, maxInflight: 1, autostart: true,
    })
    await harness.ctx.atlasChannels.putNode({
      node, ifRevision: null,
    })
    await harness.ctx.atlasChannels.putCredentials({
      nodeId: node.id, values: {
        secret: 'never-export-this',
      }, remove: [],
    })
    await harness.ctx.atlasChannels.control(node.id, 'running')
    const incoming = {
      messageId: 'one', conversation: 'private:user', sender: 'user', text: 'bounded request', scene: 'private' as const, target: 'user', contextToken: '',
    }
    const admitted = await Promise.allSettled([harness.ctx.atlasChannels.receive(node.id,
      incoming),
    harness.ctx.atlasChannels.receive(node.id,
      {
        ...incoming, messageId: 'two',
      })])
    expect(admitted.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(admitted.filter(result => result.status === 'rejected')).toHaveLength(1)
    await vi.waitFor(() =>{  expect(adapter.requests).toHaveLength(1) }, { timeout: 10_000 })
    const document = harness.ctx.atlasChannels.exportBackup()
    expect(document).not.toContain('never-export-this')
    harness.ctx.atlasChannels.validateBackup(document)
    const fresh = await mount(new MockAdapter([]))
    await fresh.ctx.atlasChannels.restoreBackup(document)
    await fresh.ctx.atlasChannels.restoreBackup(document)
    const restored = fresh.ctx.atlasChannels.catalog()
    expect(restored.nodes[0]).toMatchObject({
      desired: 'stopped', autostart: false,
    })
    expect(restored.statuses[0]?.state).toBe('stopped')
    expect(restored.deliveries[0]?.status).toBe('unknown')
    expect(await fresh.ctx.atlasChannels.credentialStatus(node.id)).toMatchObject({
      secret: false,
    })
    const conflict = JSON.parse(document) as {
      state: {
        nodes: Array<{
          name: string
        }>
      }
    }
    if (conflict.state.nodes[0])
      conflict.state.nodes[0].name = 'conflicting'
    await expect(fresh.ctx.atlasChannels.restoreBackup(JSON.stringify(conflict))).rejects.toThrow('restore-nonempty-domain')
    await harness.ctx.atlasChannels.control(node.id, 'stopped')
    expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('cancelled')
  })
  it('updates existing Bot model and persona while immutable preset changes start a fresh DSH session', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('before change'), textResponse('after change'), textResponse('new preset')])
    const harness = await mount(adapter)
    const node = nodeFixture(harness.root, 'config-change', platform.origin, { publicKey, persona: 'Initial Bot persona' })
    await harness.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await harness.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: 'synthetic-secret' }, remove: [] })
    await harness.ctx.atlasChannels.control(node.id, 'running')
    const event = (id: string) => ({ op: 0, d: { id, author: { id: 'same-user' }, content: id } })
    await qqCallback(harness.url, node.id, event('before'))
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    const before = harness.ctx.atlasChannels.catalog().bindings[0]?.sessionId
    const current = harness.ctx.atlasChannels.catalog().nodes[0]
    if (!current) throw new Error('node-missing')
    expect(await harness.ctx.atlasChannels.putNode({ node: { ...current, model: 'new-model', persona: 'Updated Bot persona' }, ifRevision: current.revision })).toMatchObject({ ok: true })
    await qqCallback(harness.url, node.id, event('after'))
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[1]?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(harness.ctx.atlasChannels.catalog().bindings[0]?.sessionId).toBe(before)
    expect(adapter.requests[1]?.model).toBe('new-model')
    expect(JSON.stringify(adapter.requests[1])).toContain('Updated Bot persona')
    const release = await harness.ctx.agentPresets.register({ id: 'alternate', plugins: [] })
    harness.ctx.effect(() => release)
    const latest = harness.ctx.atlasChannels.catalog().nodes[0]
    if (!latest) throw new Error('node-missing')
    await harness.ctx.atlasChannels.putNode({ node: { ...latest, agentPreset: 'alternate' }, ifRevision: latest.revision })
    await qqCallback(harness.url, node.id, event('different-preset'))
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[2]?.status).toBe('delivered') }, { timeout: 10_000 })
    expect(harness.ctx.atlasChannels.catalog().bindings[0]?.sessionId).not.toBe(before)
    expect(JSON.stringify(adapter.requests[2]?.messages)).not.toContain('before change')
    const binding = harness.ctx.atlasChannels.catalog().bindings[0]
    if (!binding || !before) throw new Error('binding-missing')
    expect(harness.ctx.atlasChannels.catalog().sessionIds).toEqual([before, binding.sessionId])
    await harness.ctx.atlasChannels.control(node.id, 'stopped')
    expect(await harness.ctx.atlasChannels.clearHistory(binding.key)).toMatchObject({ ok: true })
    expect(harness.ctx.atlasChannels.catalog().deliveries).toHaveLength(0)
    expect(harness.ctx.atlasChannels.catalog().sessionIds).toEqual([before, binding.sessionId])
    await harness.close(false)
    resources.pop()
    const restarted = await mount(new MockAdapter([]), harness.root)
    expect(restarted.ctx.atlasChannels.catalog().sessionIds).toEqual([before, binding.sessionId])
    const historical = channelStateSchema.parse(objectOf(JSON.parse(restarted.ctx.atlasChannels.exportBackup())).state)
    historical.nodes = []
    historical.routes = []
    historical.bindings = []
    historical.deliveries = []
    historical.seen = []
    const restored = await mount(new MockAdapter([]))
    await restored.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: historical }))
    expect(restored.ctx.atlasChannels.catalog().sessionIds).toEqual([before, binding.sessionId])
    await expect(restored.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: {
      nodes: [], routes: [], bindings: [], deliveries: [], seen: [], cursors: {},
    } }))).rejects.toThrow('restore-nonempty-domain')
  })

  it('derives Bot identities from legacy bindings and deliveries when the retained-id field is absent', async () => {
    const harness = await mount(new MockAdapter([]))
    const legacy = channelStateSchema.parse({ nodes: [], routes: [], bindings: [], deliveries: [], seen: [], cursors: {} })
    expect(legacy.sessionIds).toEqual([])
    delete legacy.sessionIds
    await harness.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: legacy }))
    expect(harness.ctx.atlasChannels.catalog().sessionIds).toEqual([])
    const platform = await protocolServer()
    const source = await mount(new MockAdapter([textResponse('legacy reply')]))
    const node = nodeFixture(source.root, 'legacy-bot', platform.origin, { publicKey })
    await source.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await source.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: 'synthetic-secret' }, remove: [] })
    await source.ctx.atlasChannels.control(node.id, 'running')
    await qqCallback(source.url, node.id, { op: 0, d: { id: 'legacy', author: { id: 'user' }, content: 'legacy request' } })
    await vi.waitFor(() => { expect(source.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10000 })
    const old = channelStateSchema.parse(objectOf(JSON.parse(source.ctx.atlasChannels.exportBackup())).state)
    const expected = old.bindings[0]!.sessionId
    delete old.sessionIds
    await harness.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: old }))
    expect(harness.ctx.atlasChannels.catalog().sessionIds).toEqual([expected])
    await harness.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: old }))
    expect(harness.ctx.atlasChannels.catalog().sessionIds).toEqual([expected])
  })

  it('keeps the original DSH conversation usable after deleting its Bot', async () => {
    const platform = await protocolServer()
    const adapter = new MockAdapter([textResponse('Bot reply'), textResponse('Desktop follow-up')])
    const harness = await mount(adapter)
    const node = nodeFixture(harness.root, 'deleted-bot', platform.origin, { publicKey, persona: 'Temporary Bot persona', toolAllow: null })
    await harness.ctx.atlasChannels.putNode({ node, ifRevision: null })
    await harness.ctx.atlasChannels.putCredentials({ nodeId: node.id, values: { secret: 'synthetic-secret' }, remove: [] })
    await harness.ctx.atlasChannels.control(node.id, 'running')
    await qqCallback(harness.url, node.id, { op: 0, d: { id: 'before-delete', author: { id: 'user' }, content: 'Bot input' } })
    await vi.waitFor(() =>{  expect(harness.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered') }, { timeout: 10_000 })
    const binding = harness.ctx.atlasChannels.catalog().bindings[0]
    if (!binding) throw new Error('binding-missing')
    const agent = harness.ctx.agents.get(binding.sessionId)
    if (!agent) throw new Error('agent-missing')
    expect(await harness.ctx.atlasChannels.deleteNode(node.id)).toMatchObject({ ok: true })
    expect(harness.ctx.atlasChannels.catalog().nodes).toHaveLength(0)
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue on desktop after Bot deletion' }] }))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(2)
    expect(JSON.stringify(adapter.requests[1])).not.toContain('Temporary Bot persona')
    expect(harness.ctx.atlasChannels.catalog().deliveries).toHaveLength(1)
    expect(platform.sent).toHaveLength(1)
  })

})
