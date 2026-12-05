/** QQ 和企业微信签名、加密与四平台消息归一化。 */
import { ChannelError } from './error.ts'
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto'
import { z } from 'zod'
import type { ChannelIncoming, ChannelPlatform } from './types.ts'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
/** 平台 JSON 对象，未知字段仅在协议解析处读取。 */
export type PlatformObject = Record<string, unknown>
/** 在协议边界要求 JSON 对象。
 * @param value 输入。
 * @returns 校验后的对象。
 */
export function objectOf(value: unknown): PlatformObject { return z.record(z.string(), z.unknown()).parse(value) }
/** 解析平台 JSON，将超出安全整数范围的整数字面量保留为字符串身份。
 * @param text 原始 JSON 文本。
 * @returns 已校验的平台对象。
 */
export function parsePlatformJson(text: string): PlatformObject {
  return objectOf(JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source ?? ''))
      return context?.source
    return value
  }))
}
/** 读取可选嵌套对象。
 * @param value 输入。
 * @returns 对象或空对象。
 */
export function optionalObject(value: unknown): PlatformObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? objectOf(value) : {}
}
/** 读取协议字符串或数值身份。
 * @param value 输入。
 * @returns 字符串。
 */
export function textOf(value: unknown): string { return typeof value === 'string' || typeof value === 'number' ? String(value) : '' }
/** 对字节序列做恒定时间比较。
 * @param a 第一值。
 * @param b 第二值。
 * @returns 是否相同。
 */
export function equalSecret(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
/** QQ Ed25519 验签；时间戳参与签名，事件还须验证新鲜度。
 * @param key 公钥十六进制。
 * @param signature 签名。
 * @param timestamp 秒时间戳。
 * @param body 原始字节。
 */
export function verifyQq(key: string, signature: string, timestamp: string, body: Buffer): void {
  if (!/^[a-f0-9]{64}$/i.test(key) || !/^[a-f0-9]{128}$/i.test(signature) || !/^\d+$/.test(timestamp))
    throw new ChannelError('invalid-signature')
  const publicKey = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'hex')]), format: 'der', type: 'spki',
  })
  if (!verify(null, Buffer.concat([Buffer.from(timestamp), body]), publicKey, Buffer.from(signature, 'hex')))
    throw new ChannelError('invalid-signature')
}
/** QQ 回调地址握手签名。
 * @param secret 平台应用 secret。
 * @param timestamp 平台时间。
 * @param token 握手原文。
 * @returns 签名字节十六进制。
 */
export function qqChallenge(secret: string, timestamp: string, token: string): string {
  if (secret === '')
    throw new ChannelError('missing-credential')
  let seed = Buffer.from(secret)
  while (seed.length < 32)
    seed = Buffer.concat([seed, seed])
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed.subarray(0, 32)]), format: 'der', type: 'pkcs8',
  })
  return sign(null, Buffer.from(timestamp + token), key).toString('hex')
}
/** 企业微信 SHA1 签名。
 * @param token 凭据。
 * @param timestamp 秒时间。
 * @param nonce 随机值。
 * @param encrypted 密文。
 * @returns 摘要。
 */
export function wecomSignature(token: string, timestamp: string, nonce: string, encrypted: string): string {
  return createHash('sha1').update([token, timestamp, nonce, encrypted].sort().join('')).digest('hex')
}
/** 检查平台事件重放窗口。
 * @param timestamp 秒时间戳。
 * @param windowMs 可配置窗口。
 */
export function assertFresh(timestamp: string, windowMs: number): void {
  if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp) * 1000) > windowMs)
    throw new ChannelError('stale-timestamp')
}
function aesKey(encoded: string): Buffer {
  const key = Buffer.from(encoded + '=', 'base64')
  if (key.length !== 32)
    throw new ChannelError('invalid-aes-key')
  return key
}
/** 验证并解密企业微信消息和接收方身份。
 * @param encoded AES key。
 * @param encrypted 密文。
 * @param receiver 预期接收方。
 * @returns UTF8 原文。
 */
export function decryptWecom(encoded: string, encrypted: string, receiver: string): string {
  const key = aesKey(encoded)
  const cipher = createDecipheriv('aes-256-cbc', key, key.subarray(0, 16))
  cipher.setAutoPadding(false)
  const raw = Buffer.concat([cipher.update(Buffer.from(encrypted, 'base64')), cipher.final()])
  const pad = raw.at(-1)
  if (pad === undefined || pad < 1 || pad > 32 || raw.length < 20 + pad || !raw.subarray(-pad).every(v => v === pad))
    throw new ChannelError('invalid-ciphertext')
  const plain = raw.subarray(0, -pad)
  const size = plain.readUInt32BE(16)
  if (size > plain.length - 20 || !equalSecret(plain.subarray(20 + size).toString(), receiver))
    throw new ChannelError('invalid-receiver')
  return plain.subarray(20, 20 + size).toString('utf8')
}
/** 随机前缀加密企业微信回复。
 * @param encoded AES key。
 * @param plainText 回复。
 * @param receiver 接收方。
 * @returns Base64 密文。
 */
export function encryptWecom(encoded: string, plainText: string, receiver: string): string {
  const key = aesKey(encoded)
  const text = Buffer.from(plainText)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(text.length)
  const plain = Buffer.concat([randomBytes(16), length, text, Buffer.from(receiver)])
  const padding = 32 - plain.length % 32
  const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16))
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.alloc(padding, padding)])), cipher.final()]).toString('base64')
}
/** 归一化四平台文本事件；身份缺失和不支持类型明确拒绝。
 * @param platform 平台。
 * @param input 平台消息。
 * @param images 已下载并通过原生附件准入的图片。
 * @returns 规范消息。
 */
export function normalizeIncoming(platform: ChannelPlatform, input: PlatformObject,
  images: readonly ImageAttachmentRef[] = []): ChannelIncoming {
  if (platform === 'weixin_oc') {
    const items = z.array(z.unknown()).parse(input.item_list)
    const text = items.filter(item => optionalObject(item).type === 1).map(item => textOf(optionalObject(optionalObject(item).text_item).text)).join('\n').trim()
    const user = textOf(input.from_user_id)
    return required({
      messageId: textOf(input.message_id ?? input.msg_id), conversation: user, sender: user, text, scene: 'private', target: user, contextToken: textOf(input.context_token),
      ...(images.length > 0 ? { images: [...images] } : {}),
    })
  }
  if (platform === 'wecom_ai_bot') {
    const sender = textOf(input.userid ?? optionalObject(input.from).userid)
    const conversation = textOf(input.conversation_id ?? input.chatid)
            || sender
    return required({
      messageId: textOf(input.msgid ?? input.message_id), conversation, sender, text: textOf(optionalObject(input.text).content).trim(), scene: input.chattype === 'group' ? 'group' : 'private', target: conversation, contextToken: '',
    })
  }
  const author = optionalObject(input.author)
  const group = textOf(input.group_openid)
  const channel = textOf(input.channel_id)
  const user = textOf(input.user_openid ?? input.author_openid ?? author.user_openid ?? author.id)
  const scene = group !== '' ? 'group' : channel !== '' ? (input.direct_message === true ? 'guild-dm' : 'channel') : 'private'
  const target = group || channel || user
  return required({
    messageId: textOf(input.id ?? input.event_id), conversation: [scene, target].join(':'), sender: user, text: textOf(input.content).replace(/^<@!?\w+>\s*/, '').trim(), scene, target: scene === 'guild-dm' ? textOf(input.guild_id) : target, contextToken: '',
  })
}
function required(value: ChannelIncoming): ChannelIncoming {
  if ([value.messageId, value.conversation, value.sender, value.target].some(v => v === '') || value.text === '' && (value.images?.length ?? 0) === 0)
    throw new ChannelError('unsupported-or-incomplete-message')
  return value
}
