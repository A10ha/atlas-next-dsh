/** 微信图片下载、原生附件准入及加密上传，不保存平台临时访问参数。 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { AttachmentStore, ImageAttachmentRef, ImageMediaType, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { ChannelIncoming, ChannelNode } from './types.ts'
import type { ChannelSecrets } from './native.ts'
import { platformRequest, weixinHeaders } from './native.ts'
import { ChannelError } from './error.ts'
import { objectOf, optionalObject, textOf, type PlatformObject } from './protocol.ts'

/** CDN 部署地址和单文件传输预算。 */
export interface MediaPolicy {
  cdnOrigin: string
  maxBytes: number
  requestTimeoutMs: number
}

/** 从已解密字节识别候选格式，完整格式与像素校验仍由原生附件服务完成。
 * @param data 已下载并解密的编码图片。
 * @returns 原生附件支持的图片媒体类型。
 */
export function imageMediaType(data: Uint8Array): ImageMediaType {
  const bytes = Buffer.from(data)
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif'
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  throw new ChannelError('media-image-unsupported')
}

function imageKey(image: PlatformObject, media: PlatformObject): Buffer | undefined {
  const direct = textOf(image.aeskey)
  if (direct !== '') {
    if (!/^[0-9a-fA-F]{32}$/.test(direct)) throw new ChannelError('media-key-invalid')
    return Buffer.from(direct, 'hex')
  }
  const encoded = textOf(media.aes_key)
  if (encoded === '') return undefined
  const raw = Buffer.from(encoded, 'base64')
  if (raw.length === 16) return raw
  const hex = raw.toString('ascii')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new ChannelError('media-key-invalid')
  return Buffer.from(hex, 'hex')
}

/** 由同一原生附件服务保存入站和出站图片的微信媒体传输。 */
export class WeixinMedia {
  /**
   * @param attachments 已挂载的原生附件服务。
   * @param policy 已验证的 CDN origin 与传输预算。
   */
  constructor(private readonly attachments: AttachmentStore, private readonly policy: MediaPolicy) {}

  private address(value: string): URL {
    const url = new URL(value)
    if (url.origin !== this.policy.cdnOrigin || url.username !== '' || url.password !== '' || url.hash !== '')
      throw new ChannelError('media-origin-rejected')
    return url
  }

  private async bytes(url: URL, init: RequestInit, signal: AbortSignal): Promise<{ data: Buffer; headers: Headers }> {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(this.policy.requestTimeoutMs)]) })
    if (response.status !== 200) {
      await response.body?.cancel()
      throw new ChannelError('media-http')
    }
    const maxBytes = this.policy.maxBytes + 16
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
      await response.body?.cancel()
      throw new ChannelError('media-too-large')
    }
    if (!response.body) throw new ChannelError('media-empty')
    const reader = response.body.getReader()
    const chunks: Buffer[] = []
    let size = 0
    try {
      while (true) {
        const result = await reader.read()
        if (result.done) break
        size += result.value.byteLength
        if (size > maxBytes) throw new ChannelError('media-too-large')
        chunks.push(Buffer.from(result.value))
      }
    }
    finally { await reader.cancel(); reader.releaseLock() }
    return { data: Buffer.concat(chunks), headers: response.headers }
  }

  /** 下载平台图片并在返回前准入原生持久附件。
   * @param payload 当前平台消息；临时 URL 与密钥只在本次操作中读取。
   * @param signal Bot 连接生命周期。
   * @returns 按平台消息顺序保存的附件引用。
   */
  async receive(payload: PlatformObject, signal: AbortSignal): Promise<readonly ImageAttachmentRef[]> {
    const items = Array.isArray(payload.item_list) ? payload.item_list.map(optionalObject).filter(item => item.type === 2) : []
    if (items.length > this.attachments.imageLimits.maxImagesPerMessage) throw new ChannelError('media-too-many-images')
    const inputs: SaveImageAttachment[] = []
    for (const item of items) {
      const image = objectOf(item.image_item)
      const media = objectOf(image.media)
      const fullUrl = textOf(media.full_url)
      const parameter = textOf(media.encrypt_query_param)
      if (fullUrl === '' && parameter === '') throw new ChannelError('media-url-missing')
      const url = this.address(fullUrl || new URL(`/c2c/download?${new URLSearchParams({ encrypted_query_param: parameter })}`, this.policy.cdnOrigin).href)
      let { data } = await this.bytes(url, {}, signal)
      const key = imageKey(image, media)
      if (key) {
        try {
          const decipher = createDecipheriv('aes-128-ecb', key, null)
          data = Buffer.concat([decipher.update(data), decipher.final()])
        }
        catch (error: unknown) { throw new ChannelError('media-decryption-failed', { cause: error }) }
      }
      if (data.byteLength > this.policy.maxBytes) throw new ChannelError('media-too-large')
      inputs.push({ data, mediaType: imageMediaType(data), name: `weixin-image-${inputs.length + 1}` })
    }
    signal.throwIfAborted()
    const refs = await this.attachments.saveImages(inputs)
    signal.throwIfAborted()
    return refs
  }

  /** 上传原生图片并等待平台接受回复；发送阶段的未知结果使用独立错误代码。
   * @param node 微信 Bot 的配置。
   * @param incoming 当前入站的回复目标与临时上下文。
   * @param image 本轮明确交付的持久图片引用。
   * @param secrets 当前 Bot 凭据。
   * @param signal 消息任务生命周期。
   * @returns 平台接受图片的回执。
   */
  async send(node: ChannelNode, incoming: ChannelIncoming, image: ImageAttachmentRef,
    secrets: ChannelSecrets, signal: AbortSignal): Promise<string> {
    if (!secrets.bot_token || incoming.contextToken === '') throw new ChannelError('missing-credential-or-context')
    const stored = await this.attachments.readImage(image, signal)
    const data = Buffer.from(stored.data)
    if (data.byteLength > this.policy.maxBytes) throw new ChannelError('media-too-large')
    const key = randomBytes(16)
    const cipher = createCipheriv('aes-128-ecb', key, null)
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
    const filekey = randomBytes(16).toString('hex')
    const upload = await platformRequest(node.apiOrigin, '/ilink/bot/getuploadurl', {
      method: 'POST', headers: weixinHeaders(secrets.bot_token), body: JSON.stringify({
        base_info: { channel_version: 'atlas' }, filekey, media_type: 1, to_user_id: incoming.target,
        rawsize: data.byteLength, rawfilemd5: createHash('md5').update(data).digest('hex'), filesize: encrypted.byteLength,
        no_need_thumb: true, aeskey: key.toString('hex'),
      }),
    }, this.policy.requestTimeoutMs, signal)
    const fullUrl = textOf(upload.upload_full_url)
    const parameter = textOf(upload.upload_param)
    if (fullUrl === '' && parameter === '') throw new ChannelError('media-url-missing')
    const url = this.address(fullUrl || new URL(`/c2c/upload?${new URLSearchParams({ encrypted_query_param: parameter, filekey })}`, this.policy.cdnOrigin).href)
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: encrypted,
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(this.policy.requestTimeoutMs)]) })
    await response.body?.cancel()
    if (response.status !== 200) throw new ChannelError('media-http')
    const uploaded = response.headers.get('x-encrypted-param') ?? ''
    if (uploaded === '') throw new ChannelError('media-upload-receipt-missing')
    signal.throwIfAborted()
    try {
      const result = await platformRequest(node.apiOrigin, '/ilink/bot/sendmessage', {
        method: 'POST', headers: weixinHeaders(secrets.bot_token), body: JSON.stringify({
          base_info: { channel_version: 'atlas' }, msg: {
            from_user_id: '', to_user_id: incoming.target, client_id: filekey, message_type: 2, message_state: 2,
            context_token: incoming.contextToken, item_list: [{ type: 2, image_item: {
              media: { encrypt_query_param: uploaded, aes_key: Buffer.from(key.toString('hex')).toString('base64'), encrypt_type: 1 },
              mid_size: encrypted.byteLength,
            } }],
          },
        }),
      }, this.policy.requestTimeoutMs, signal)
      return JSON.stringify({ transport: 'weixin-image', messageId: textOf(result.message_id), accepted: true })
    }
    catch (error: unknown) {
      if (error instanceof ChannelError && ['platform-rejected', 'platform-auth-expired'].includes(error.code)) throw error
      throw new ChannelError('media-send-outcome-unknown', { cause: error })
    }
  }
}
