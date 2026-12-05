/** 真实 SDK、渠道服务与隔离 QQ 协议服务组成的录制场景。 */
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const inject = ['atlasChannels', 'agents', 'webServer', 'credentials', 'llm', 'tools', 'approval', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx 场景所有者。 @param {{evidencePath:string}} config 无秘密证据路径。 */
export async function apply(ctx, config) {
  const fixedTime = 1793538000000
  const originalNow = Date.now
  ctx.effect(() => { Date.now = () => fixedTime; return () => { Date.now = originalNow } })
  const parentId = 'fixture-root-session'
  const nodeId = 'atlas-snapshot-channel'
  const texts = process.env.DSH_SNAPSHOT_FILE === undefined ? ['Channel first request', 'Summary']
    : (await readFile(process.env.DSH_SNAPSHOT_FILE, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
      .filter(row => row.type === 'user/message' && row.data.source.kind === 'atlas-channel')
      .map(row => row.data.content.filter(block => block.type === 'text').map(block => block.text).join(''))
  if (texts.length !== 2) throw new Error('Channel recording requires two canonical platform inputs')
  const seed = Buffer.from('atlas-channel-synthetic-secret-32').subarray(0, 32)
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')
  const controller = new AbortController()
  const tasks = new Set()
  const sent = []
  const failures = []
  const { defineTool } = await ctx.loader.import('@deepseek-ai/dsh-tools')
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'channel_permission_action', description: 'Write a synthetic marker after a user permission decision.', parameters: {},
    output: { schema: { type: 'boolean' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(_args, exec) {
      if (exec.agent === undefined) throw new Error('Permission fixture requires an Agent')
      const outcome = await ctx.approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, signal: exec.signal, reason: 'Write the synthetic approval marker.' })
      if (outcome !== 'allowed-once') return false
      await writeFile(join(dirname(config.evidencePath), 'permission-effect.txt'), 'approved')
      return true
    },
  })))
  let configured = false
  let firstSent = false
  let secondSent = false
  let evidenceWritten = false
  const track = promise => {
    const task = promise.catch(error => { failures.push(String(error)); ctx.logger.error(error) }).finally(() => { tasks.delete(task) })
    tasks.add(task)
  }
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks).toString('utf8')
    if (request.url === '/app/getAppAccessToken') {
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ access_token: 'synthetic-access-token', expires_in: 3600 })); return
    }
    if (request.url !== '/v2/groups/synthetic-group/messages' || request.headers.authorization !== 'QQBot synthetic-access-token') {
      response.writeHead(400); response.end(); return
    }
    const message = JSON.parse(body)
    const approval = /确认 ([\da-f-]{36})/u.exec(message.content)
    if (approval === null) {
      const expected = message.msg_id === 'synthetic-message-1' ? 'Which report format? Reply Summary or Full report.' : 'Atlas channel reply verified.'
      if (message.content !== expected) throw new Error('Protocol service received an unexpected DSH reply')
    }
    sent.push({ text: message.content, replyTo: message.msg_id })
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ id: 'synthetic-receipt-' + sent.length }))
    if (approval !== null) track(incoming(4, `确认 ${approval[1]}`))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Protocol server has no TCP port')
  ctx.effect(() => async () => {
    controller.abort()
    await Promise.allSettled([...tasks])
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  const incoming = async (ordinal, text = texts[ordinal - 1]) => {
    const payload = { op: 0, t: 'GROUP_AT_MESSAGE_CREATE', d: { id: 'synthetic-message-' + ordinal, group_openid: 'synthetic-group', author: { id: 'synthetic-user' }, content: text } }
    const body = JSON.stringify(payload)
    const timestamp = String(fixedTime / 1000)
    const signature = sign(null, Buffer.concat([Buffer.from(timestamp), Buffer.from(body)]), key).toString('hex')
    const result = await fetch(`http://127.0.0.1:${ctx.webServer.port}/atlas/channels/callback/${nodeId}`, { method: 'POST', signal: controller.signal, headers: { 'content-type': 'application/json', 'x-signature-timestamp': timestamp, 'x-signature-ed25519': signature }, body })
    if (result.status !== 200) throw new Error('Signed platform input was rejected')
    await result.body?.cancel()
  }
  ctx.on('agent/created', async ({ agent }) => {
    if (agent.id !== parentId || configured) return
    configured = true
    const node = { id: nodeId, name: 'Synthetic channel Bot', platform: 'qq_official_webhook', enabled: true, autostart: false, desired: 'stopped', transport: 'native', globalWorkspace: true, cwd: agent.session.header.cwd, agentPreset: 'atlas-snapshot-standard', permissionPreset: 'read-only', provider: 'atlas-controlled', model: 'atlas-test', persona: 'You are the synthetic Atlas channel Bot.', toolAllow: null, apiOrigin: `http://127.0.0.1:${address.port}`, tokenOrigin: `http://127.0.0.1:${address.port}`, appId: 'synthetic-app', publicKey, receiveId: '', maxInflight: 4, revision: 1 }
    await ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: { nodes: [node], routes: [{ id: 'synthetic-route', sourceNodeId: nodeId, targetNodeId: nodeId, priority: 10, conversation: 'group:synthetic-group', sender: 'synthetic-user', pattern: '^Channel', enabled: true }], bindings: [{ key: JSON.stringify([nodeId, 'group:synthetic-group']), sourceNodeId: nodeId, targetNodeId: nodeId, conversation: 'group:synthetic-group', sessionId: parentId, mode: 'bot' }], deliveries: [], cursors: {}, seen: [] } }))
    const result = await ctx.atlasChannels.putCredentials({ nodeId, values: { secret: seed.toString('utf8') }, remove: [] })
    if (!result.ok) throw new Error('Synthetic credential configuration failed')
    await ctx.atlasChannels.control(nodeId, 'running')
  })
  ctx.on('session/event', (session, event) => {
    if (session.id !== parentId || event.type !== 'turn/end' || event.data.turn !== 1 || firstSent) return
    firstSent = true
    track(incoming(1))
  })
  ctx.on('domain/changed', change => {
    if (change.domain !== 'atlas_channels' || !configured) return
    const catalog = ctx.atlasChannels.catalog()
    if (catalog.deliveries.length === 1 && catalog.deliveries[0].status === 'delivered' && !secondSent) {
      secondSent = true
      track((async () => {
        await ctx.atlasChannels.control(nodeId, 'paused')
        await incoming(3, 'Channel input while replies are paused')
        const paused = ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === 'synthetic-message-3')
        if (paused?.status !== 'desktop' || paused.error !== 'reply-paused') throw new Error('Paused platform input was not retained for manual handling')
        await ctx.atlasChannels.control(nodeId, 'running')
        await incoming(1)
        await incoming(2)
      })())
    }
    if (catalog.deliveries.length === 4 && catalog.deliveries.filter(item => item.status === 'delivered').length === 3 && !evidenceWritten) {
      evidenceWritten = true
      const binding = catalog.bindings[0]
      if (binding.sessionId !== parentId || binding.targetNodeId !== nodeId || sent.length !== 3) throw new Error('Channel identity or real receipt was lost')
      track(writeFile(config.evidencePath, JSON.stringify({ statuses: catalog.deliveries.map(item => item.status), replies: sent, sources: catalog.deliveries.map(item => item.nodeId), sessionId: binding.sessionId, sessionIds: catalog.sessionIds, duplicateSuppressed: catalog.deliveries.length === 4, pausedRecorded: catalog.deliveries.some(item => item.error === 'reply-paused'), failures })))
    }
  })
  ctx.on('llm/stream', async function* (request, next) {
    const channel = request.messages.filter(message => message.source.kind === 'atlas-channel').at(-1)
    if (channel !== undefined && !JSON.stringify(request).includes('You are the synthetic Atlas channel Bot.')) throw new Error('Bot persona missing from the actual model request')
    if (channel !== undefined && !JSON.stringify(request).includes('global read-only workspace')) throw new Error('Global workspace missing from the actual model request')
    if (channel !== undefined && !JSON.stringify(request).includes('The user is talking to you through a Bot')) throw new Error('Bot interaction instructions missing from the actual model request')
    yield* next()
  })
  ctx.on('user-questions/request', () => { throw new Error('Bot question reached a desktop answerer') })
}
