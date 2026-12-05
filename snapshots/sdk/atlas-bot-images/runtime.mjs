/** 本机微信协议输入与原生会话、模型请求和逐项回执的可回放证据。 */
import { writeFile } from 'node:fs/promises'

export const inject = ['atlasChannels', 'agents', 'credentials', 'llm', 'attachments']
/** @param {import('@deepseek-ai/cordis').Context} ctx 场景所有者。 @param {{evidencePath:string}} config 无秘密证据路径。 */
export async function apply(ctx, config) {
  const originalNow = Date.now
  ctx.effect(() => { Date.now = () => 1793538000000; return () => { Date.now = originalNow } })
  const sessionId = 'fixture-image-session'
  const nodeId = 'atlas-synthetic-image-bot'
  let configured = false
  let modelImage
  let evidenceWritten = false
  const tasks = new Set()
  ctx.effect(() => async () => { await Promise.allSettled([...tasks]) })
  ctx.on('agent/created', async ({ agent }) => {
    if (agent.id !== sessionId || configured) return
    configured = true
    const origin = process.env.DSH_ATLAS_IMAGE_ORIGIN
    const node = { id: nodeId, name: 'Synthetic image Bot', platform: 'weixin_oc', enabled: true, autostart: false, desired: 'stopped', transport: 'native', cwd: agent.session.header.cwd, agentPreset: 'atlas-image-standard', permissionPreset: 'workspace-write', provider: 'atlas-images-controlled', model: 'atlas-image-test', persona: 'You are the synthetic Atlas image Bot.', toolAllow: [], apiOrigin: origin, tokenOrigin: origin, appId: '', publicKey: '', receiveId: '', maxInflight: 1, revision: 1 }
    await ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state: { nodes: [node], routes: [], bindings: [{ key: JSON.stringify([nodeId, 'synthetic-user']), sourceNodeId: nodeId, targetNodeId: nodeId, conversation: 'synthetic-user', sessionId, mode: 'bot' }], deliveries: [], cursors: {}, seen: [] } }))
    const saved = await ctx.atlasChannels.putCredentials({ nodeId, values: { bot_token: 'synthetic-image-token' }, remove: [] })
    if (!saved.ok) throw new Error('Synthetic image credentials could not be saved')
    await ctx.atlasChannels.control(nodeId, 'running')
  })
  ctx.on('llm/stream', async function* (request, next) {
    const channel = request.messages.filter(message => message.source.kind === 'atlas-channel').at(-1)
    if (channel !== undefined) {
      const images = channel.content.filter(block => block.type === 'image')
      if (images.length !== 1 || !images[0].attachment.attachmentId.startsWith('sha256:')) throw new Error('Actual model request lost the native image reference')
      modelImage = images[0].attachment
    }
    yield* next()
  })
  ctx.on('domain/changed', change => {
    if (change.domain !== 'atlas_channels' || evidenceWritten) return
    const delivery = ctx.atlasChannels.catalog().deliveries[0]
    if (delivery?.status !== 'delivered') return
    evidenceWritten = true
    const task = writeFile(config.evidencePath, JSON.stringify({ modelImage, incomingImages: delivery.incoming.images, replyParts: delivery.replyParts, receipt: delivery.receipt, sessionId: delivery.sessionId }))
      .catch(error => { ctx.logger.error(error) })
    tasks.add(task)
    void task.then(() => { tasks.delete(task) })
  })
}
