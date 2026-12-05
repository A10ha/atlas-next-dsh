/** 渠道配置与磁盘数据的唯一 JSON 校验。 */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ChannelNodeId, ChannelRouteId, ChannelDeliveryId, ChannelState, ChannelIncoming, ChannelDelivery } from './types.ts'
const nodeId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).transform(v => brandString<ChannelNodeId>(v))
const nonempty = z.string().min(1)
const sessionId = nonempty.transform(v => brandString<SessionId>(v))
const origin = z.url().refine((value) => {
  const url = new URL(value)
  return (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
        && url.username === '' && url.password === '' && url.pathname === '/' && url.search === '' && url.hash === ''
})
/** 节点输入校验，HTTP 本地替身仅允许 loopback。 */
export const channelNodeSchema = z.object({
  id: nodeId, name: nonempty.max(160), platform: z.enum(['qq_official', 'qq_official_webhook', 'wecom_ai_bot', 'weixin_oc']),
  enabled: z.boolean(), autostart: z.boolean(), desired: z.enum(['running', 'paused', 'stopped']), transport: z.enum(['native', 'abp']),
  globalWorkspace: z.boolean().default(false),
  cwd: z.string(), agentPreset: nonempty, permissionPreset: nonempty, provider: nonempty, model: nonempty,
  persona: z.string().max(16000), toolAllow: z.array(nonempty).nullable(), apiOrigin: origin, tokenOrigin: origin,
  appId: z.string(),
  publicKey: z.string(),
  receiveId: z.string(),
  maxInflight: z.number().int().min(1).max(64),
  revision: z.number().int().nonnegative(),
}).refine(node => node.globalWorkspace || node.cwd.length > 0, { path: ['cwd'], message: 'Workspace path is required' })
/** 路由输入校验，正则在存储前编译验证。 */
export const channelRouteSchema = z.object({
  id: nonempty.transform(v => brandString<ChannelRouteId>(v)), sourceNodeId: nodeId, targetNodeId: nodeId,
  priority: z.number().int(), conversation: z.string(), sender: z.string(), pattern: z.string().max(1000), enabled: z.boolean(),
})
/** 磁盘与备份中的原生图片引用，字节完整性由附件服务读取时核验。 */
const imageReference: z.ZodType<ImageAttachmentRef> = z.object({
  attachmentId: nonempty.transform(value => brandString<AttachmentId>(value)), mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  bytes: z.number().int().positive(), width: z.number().int().positive(), height: z.number().int().positive(), name: z.string().optional(),
  originalDimensions: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
}).transform((value): ImageAttachmentRef => {
  const { name, originalDimensions, ...ref } = value
  return { ...ref, ...(name === undefined ? {} : { name }), ...(originalDimensions === undefined ? {} : { originalDimensions }) }
})
/** 协议验证后的文本或原生图片消息输入。 */
export const channelIncomingSchema: z.ZodType<ChannelIncoming> = z.object({
  messageId: nonempty.max(500), conversation: nonempty.max(1000), sender: nonempty.max(1000), text: z.string().max(100000),
  scene: z.enum(['private', 'group', 'channel', 'guild-dm']), target: nonempty.max(1000), contextToken: z.string(),
  images: z.array(imageReference).optional(),
}).refine(value => value.text !== '' || (value.images?.length ?? 0) > 0, 'Message needs text or an admitted image')
  .transform((value): ChannelIncoming => {
    const { images, ...incoming } = value
    return { ...incoming, ...(images === undefined ? {} : { images }) }
  })
const bindingSchema = z.object({
  key: nonempty, sourceNodeId: nodeId, targetNodeId: nodeId, conversation: nonempty, sessionId,
  mode: z.enum(['bot', 'desktop']),
})
const deliverySchema: z.ZodType<ChannelDelivery> = z.object({
  id: nonempty.transform(v => brandString<ChannelDeliveryId>(v)), nodeId, incoming: channelIncomingSchema,
  bindingKey: nonempty, sessionId: sessionId.nullable(),
  status: z.enum(['received', 'running', 'delivering', 'delivered', 'desktop', 'cancelled', 'failed', 'unknown']),
  response: z.string(), receipt: z.string(), error: z.string(), createdAt: z.number().nonnegative(), updatedAt: z.number().nonnegative(),
  replyParts: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), status: z.enum(['pending', 'sending', 'delivered', 'failed', 'unknown', 'cancelled']), receipt: z.string(), error: z.string() }),
    z.object({ type: z.literal('image'), attachment: imageReference, status: z.enum(['pending', 'sending', 'delivered', 'failed', 'unknown', 'cancelled']), receipt: z.string(), error: z.string() }),
  ])).optional(),
}).transform((value): ChannelDelivery => {
  const { replyParts, ...delivery } = value
  return { ...delivery, ...(replyParts === undefined ? {} : { replyParts }) }
})
/** 完整渠道域备份及磁盘校验。 */
export const channelStateSchema: z.ZodType<ChannelState> = z.object({
  sessionIds: z.array(sessionId).default([]),
  nodes: z.array(channelNodeSchema), routes: z.array(channelRouteSchema), bindings: z.array(bindingSchema),
  deliveries: z.array(deliverySchema), seen: z.array(z.string()), cursors: z.record(z.string(), z.string()),
})
/** 独立渠道域，复用 DSH 原子存储与关闭排空。 */
export const channelDomain = defineDomain({
  name: 'atlas_channels', version: 1, tables: {},
  global: {
    schema: channelStateSchema,
    initial: {
      nodes: [],
      routes: [],
      bindings: [],
      deliveries: [],
      cursors: {},
      seen: [],
      sessionIds: [],
    },
  },
})
