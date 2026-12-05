/** Atlas 渠道持久数据与远程操作类型。 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
/** 节点身份，限当前 Atlas 数据目录。 */
export type ChannelNodeId = Branded<'AtlasChannelNodeId'>
/** 路由规则身份。 */
export type ChannelRouteId = Branded<'AtlasChannelRouteId'>
/** 入站消息和投递的稳定身份。 */
export type ChannelDeliveryId = Branded<'AtlasChannelDeliveryId'>
/** 已支持的平台协议。 */
export type ChannelPlatform = 'qq_official' | 'qq_official_webhook' | 'wecom_ai_bot' | 'weixin_oc'
/** 节点的用户配置；秘密只保存在 credentials 服务。 */
export interface ChannelNode {
  id: ChannelNodeId
  name: string
  platform: ChannelPlatform
  enabled: boolean
  /** 保留用于既有记录；启动恢复依据 enabled 和 desired。 */
  autostart: boolean
  /** 跨应用重启保留的连接和回复意图。 */
  desired: 'running' | 'paused' | 'stopped'
  transport: 'native' | 'abp'
  /** 全局只读时以用户主目录为默认位置；旧配置省略时使用指定工作区。 */
  globalWorkspace?: boolean
  cwd: string
  agentPreset: string
  permissionPreset: string
  provider: string
  model: string
  persona: string
  toolAllow: string[] | null
  apiOrigin: string
  tokenOrigin: string
  appId: string
  publicKey: string
  receiveId: string
  maxInflight: number
  revision: number
}
/** 路由匹配源节点、会话、用户及正则，按优先级选择 Bot。 */
export interface ChannelRoute {
  id: ChannelRouteId
  sourceNodeId: ChannelNodeId
  targetNodeId: ChannelNodeId
  priority: number
  conversation: string
  sender: string
  pattern: string
  enabled: boolean
}
/** 由协议验证后的入站内容。 */
export interface ChannelIncoming {
  messageId: string
  conversation: string
  sender: string
  text: string
  scene: 'private' | 'group' | 'channel' | 'guild-dm'
  target: string
  contextToken: string
  /** 已准入的原生图片；旧记录省略时表示没有图片。 */
  images?: ImageAttachmentRef[]
}
/** 渠道身份到 DSH 会话的持久映射。 */
export interface ChannelBinding {
  key: string
  sourceNodeId: ChannelNodeId
  targetNodeId: ChannelNodeId
  conversation: string
  sessionId: SessionId
  mode: 'bot' | 'desktop'
}
/** 仅平台真实成功响应才会进入 delivered；unknown 不自动重放。 */
export interface ChannelDelivery {
  id: ChannelDeliveryId
  nodeId: ChannelNodeId
  incoming: ChannelIncoming
  bindingKey: string
  sessionId: SessionId | null
  status: 'received' | 'running' | 'delivering' | 'delivered' | 'desktop' | 'cancelled' | 'failed' | 'unknown'
  response: string
  receipt: string
  error: string
  createdAt: number
  updatedAt: number
  /** 图片回复的逐项发送结果；旧文本投递记录可以省略。 */
  replyParts?: ChannelReplyPart[]
}
/** 一项真实平台回复的状态与回执。 */
export type ChannelReplyPart = {
  status: 'pending' | 'sending' | 'delivered' | 'failed' | 'unknown' | 'cancelled'
  receipt: string
  error: string
} & ({ type: 'text' } | { type: 'image'; attachment: ImageAttachmentRef })
/** Bot 域整体快照，单次替换原子提交。 */
export interface ChannelState {
  /** 曾经绑定到 Bot 的原生会话；旧数据省略时从现有映射和投递推导。 */
  sessionIds?: SessionId[]
  nodes: ChannelNode[]
  routes: ChannelRoute[]
  bindings: ChannelBinding[]
  deliveries: ChannelDelivery[]
  cursors: Record<string, string>
  seen: string[]
}
/** 当前连接状态不包含秘密。 */
export interface ChannelNodeStatus {
  id: ChannelNodeId
  state: 'stopped' | 'paused' | 'connecting' | 'ready' | 'waiting-auth' | 'waiting-callback' | 'backoff' | 'error'
  inflight: number
  error: string
  callbackPath: string
  abpPath: string
  connected: boolean
}
/** 当前扫码授权操作；二维码及验证码不进入领域存储或普通备份。 */
export interface ChannelAuthorization {
  nodeId: ChannelNodeId
  status: 'waiting' | 'scanned' | 'waiting-code' | 'confirmed' | 'expired' | 'cancelled' | 'error'
  qrCodeUrl: string
  qrCodeDataUrl: string
  expiresAt: number
  error: string
}
/** 客户端完整目录。 */
export interface ChannelCatalog {
  /** 独立于当前绑定和有限投递历史保留的 Bot 会话身份。 */
  sessionIds: SessionId[]
  nodes: ChannelNode[]
  routes: ChannelRoute[]
  bindings: ChannelBinding[]
  deliveries: ChannelDelivery[]
  statuses: ChannelNodeStatus[]
  authorizations: ChannelAuthorization[]
  credentialPresence: Record<string, Record<string, boolean>>
}
/** 新建或更新节点，revision 用于冲突检查。 */
export interface ChannelNodePut {
  node: ChannelNode
  ifRevision: number | null
}
/** 操作返回明确的提交结果。 */
export interface ChannelMutationResult {
  ok: boolean
  code: string
}
/** 平台凭据更新；空值不改变，remove 明确移除。 */
export interface ChannelCredentialsPut {
  nodeId: ChannelNodeId
  values: Record<string, string>
  remove: string[]
}
