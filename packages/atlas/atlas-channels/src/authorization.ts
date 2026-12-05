/** 微信扫码授权的临时状态、网络请求与凭据提交。 */
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import QRCode from 'qrcode'
import type { ChannelAuthorization, ChannelNode } from './types.ts'
import { ChannelError } from './error.ts'
import { platformRequest, weixinApplicationHeaders } from './native.ts'
import { textOf } from './protocol.ts'

/** 授权策略和领域提交由 Bot 服务提供。 */
export interface AuthorizationHost {
  timeoutMs: number
  pollIntervalMs: number
  requestTimeoutMs: number
  changed(): void
  saveToken(token: string): Promise<boolean>
}

function redirectOrigin(value: string, configured: string): string {
  const url = new URL(value.includes('://') ? value : `https://${value}`)
  if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '')
    throw new ChannelError('authorization-redirect-rejected')
  if (url.origin === configured)
    return configured
  if (url.protocol !== 'https:' || url.port !== '' || !url.hostname.endsWith('.weixin.qq.com'))
    throw new ChannelError('authorization-redirect-rejected')
  return url.origin
}

/** 一个 Bot 的一次扫码操作；停止会排空请求和轮询，不撤销已提交的凭据。 */
export class WeixinAuthorization {
  private readonly controller = new AbortController()
  private opening: Promise<void> | undefined
  private polling: Promise<void> | undefined
  private verificationCode = ''
  /** 当前操作的可展示状态；不包含登录凭据或已提交验证码。 */
  readonly state: ChannelAuthorization

  /**
   * @param node 已保存的微信 Bot。
   * @param host 时间策略、变更通知与受串行管理的凭据提交。
   */
  constructor(private readonly node: ChannelNode, private readonly host: AuthorizationHost) {
    this.state = { nodeId: node.id, status: 'waiting', qrCodeUrl: '', qrCodeDataUrl: '', expiresAt: Date.now() + host.timeoutMs, error: '' }
  }

  /** 当前授权是否已被停止，供凭据提交前检查。 */
  get cancelled(): boolean { return this.controller.signal.aborted }

  /** 获取二维码并启动有截止时间的状态轮询。
   * @returns 二维码可展示或已结算失败。
   */
  start(): Promise<void> {
    this.opening = this.open().catch((error: unknown) => { this.fail(error) })
    return this.opening
  }

  /** 提交当前操作要求的验证码。
   * @param code 已经输入校验的验证码。
   * @returns 当前操作是否接受验证码。
   */
  submitCode(code: string): boolean {
    if (this.state.status !== 'waiting-code' || this.controller.signal.aborted)
      return false
    this.verificationCode = code
    this.state.status = 'waiting'
    this.state.error = ''
    this.host.changed()
    return true
  }

  /** 立即禁止后续提交；凭据提交已开始时等待结算并保留已确认结果。
   * @returns 操作已停止。
   */
  async stop(): Promise<void> {
    this.controller.abort()
    await this.opening
    await this.polling
    if (this.state.status !== 'confirmed' && this.state.status !== 'error' && this.state.status !== 'expired')
      this.state.status = 'cancelled'
    this.clearQr()
    this.verificationCode = ''
    this.host.changed()
  }

  private clearQr(): void {
    this.state.qrCodeUrl = ''
    this.state.qrCodeDataUrl = ''
  }

  private fail(error: unknown): void {
    if (!this.controller.signal.aborted) {
      this.state.status = Date.now() >= this.state.expiresAt ? 'expired' : 'error'
      this.state.error = this.state.status === 'expired' ? '' : error instanceof ChannelError ? error.code : 'authorization-failed'
    }
    this.clearQr()
    this.host.changed()
  }

  private async open(): Promise<void> {
    const result = await platformRequest(this.node.apiOrigin, '/ilink/bot/get_bot_qrcode?bot_type=3', {
      method: 'POST', headers: { ...weixinApplicationHeaders(), 'content-type': 'application/json', AuthorizationType: 'ilink_bot_token',
        'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64') },
      body: JSON.stringify({ local_token_list: [] }),
    }, this.host.requestTimeoutMs, this.controller.signal)
    const qrcode = textOf(result.qrcode)
    const content = textOf(result.qrcode_img_content)
    if (qrcode === '' || qrcode.length > 4096 || content === '' || content.length > 4096)
      throw new ChannelError('authorization-qr-invalid')
    const dataUrl = await QRCode.toDataURL(content, { errorCorrectionLevel: 'M', width: 240, margin: 2 })
    this.controller.signal.throwIfAborted()
    this.state.qrCodeUrl = content
    this.state.qrCodeDataUrl = dataUrl
    this.host.changed()
    this.polling = this.poll(qrcode).catch((error: unknown) => { this.fail(error) })
  }

  private async poll(qrcode: string): Promise<void> {
    let origin = this.node.apiOrigin
    while (!this.controller.signal.aborted && Date.now() < this.state.expiresAt) {
      if (this.state.status === 'waiting-code') {
        await delay(this.host.pollIntervalMs, undefined, { signal: this.controller.signal })
        continue
      }
      const query = new URLSearchParams({ qrcode })
      if (this.verificationCode !== '') {
        query.set('verify_code', this.verificationCode)
        this.verificationCode = ''
      }
      const result = await platformRequest(origin, `/ilink/bot/get_qrcode_status?${query}`, {
        headers: weixinApplicationHeaders(),
      }, Math.min(this.host.requestTimeoutMs, Math.max(1, this.state.expiresAt - Date.now())), this.controller.signal)
      this.controller.signal.throwIfAborted()
      if (Date.now() >= this.state.expiresAt)
        break
      const status = textOf(result.status)
      const previousStatus = this.state.status
      if (status === 'confirmed') {
        const token = textOf(result.bot_token)
        const baseurl = textOf(result.baseurl)
        if (token === '')
          throw new ChannelError('authorization-token-missing')
        if (textOf(result.ilink_bot_id) === '')
          throw new ChannelError('authorization-account-missing')
        if (baseurl !== '' && redirectOrigin(baseurl, this.node.apiOrigin) !== this.node.apiOrigin)
          throw new ChannelError('authorization-origin-mismatch')
        if (!await this.host.saveToken(token))
          return
        this.state.status = 'confirmed'
        this.clearQr()
        this.host.changed()
        return
      }
      if (status === 'expired') {
        this.state.status = 'expired'
        this.clearQr()
        this.host.changed()
        return
      }
      if (status === 'scaned_but_redirect') {
        origin = redirectOrigin(textOf(result.redirect_host), this.node.apiOrigin)
        this.state.status = 'scanned'
      }
      else if (status === 'need_verifycode')
        this.state.status = 'waiting-code'
      else if (status === 'verify_code_blocked')
        throw new ChannelError('authorization-code-blocked')
      else if (status === 'binded_redirect')
        throw new ChannelError('authorization-existing-binding')
      else if (status === 'scaned' || status === 'scanned')
        this.state.status = 'scanned'
      else if (status !== 'wait')
        throw new ChannelError('authorization-status-unsupported')
      if (this.state.status !== previousStatus)
        this.host.changed()
      await delay(this.host.pollIntervalMs, undefined, { signal: this.controller.signal })
    }
    if (!this.controller.signal.aborted) {
      this.state.status = 'expired'
      this.clearQr()
      this.host.changed()
    }
  }
}
