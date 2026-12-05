/** 四平台的 HTTP 与 QQ WebSocket、微信轮询传输。 */
import { ChannelError } from './error.ts'
import { randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import type { ChannelNode, ChannelIncoming, ChannelNodeStatus } from './types.ts'
import { objectOf, optionalObject, parsePlatformJson, textOf, type PlatformObject } from './protocol.ts'
/** 每次操作重新从 credentials 读取的字段。 */
export type ChannelSecrets = Record<string, string>
/** 节点连接与持久游标的 Host 回调。 */
export interface NativeHost {
  secrets(): Promise<ChannelSecrets>
  incoming(payload: PlatformObject): Promise<void>
  status(state: ChannelNodeStatus['state'], error?: string): void
  cursor(): string
  saveCursor(value: string): Promise<void>
  requestTimeoutMs: number
  retryMinMs: number
  retryMaxMs: number
}
/** 从确定平台 origin 发出受取消和超时约束的 JSON 请求。
 * @param origin 配置的 origin。
 * @param path 固定协议路径。
 * @param init 请求。
 * @param timeoutMs 超时。
 * @param signal 节点取消。
 * @returns 平台对象。
 */
export async function platformRequest(origin: string,
  path: string,
  init: RequestInit,
  timeoutMs: number,
  signal: AbortSignal): Promise<PlatformObject> {
  const response = await fetch(new URL(path, origin), {
    ...init, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new ChannelError('platform-http')
  }
  const result = parsePlatformJson(await response.text())
  if (Number(result.errcode ?? 0) === -14 || Number(result.ret ?? 0) === -14)
    throw new ChannelError('platform-auth-expired')
  if (Number(result.errcode ?? 0) !== 0 || Number(result.ret ?? 0) !== 0 || (typeof result.code === 'number' && result.code !== 0))
    throw new ChannelError('platform-rejected')
  return result
}
/** QQ access token 不进入普通域，按操作获取，避免过期与凭据旋转不生效。
 * @param node 节点。
 * @param secrets 当前秘密。
 * @param timeoutMs 超时。
 * @param signal 取消。
 * @returns 平台 token。
 */
export async function qqToken(node: ChannelNode, secrets: ChannelSecrets, timeoutMs: number, signal: AbortSignal): Promise<string> {
  if (node.appId === '' || !secrets.secret)
    throw new ChannelError('missing-credential')
  const result = await platformRequest(node.tokenOrigin, '/app/getAppAccessToken', {
    method: 'POST', headers: {
      'content-type': 'application/json',
    }, body: JSON.stringify({
      appId: node.appId, clientSecret: secrets.secret,
    }),
  }, timeoutMs, signal)
  const token = textOf(result.access_token)
  if (token === '')
    throw new ChannelError('platform-token-missing')
  return token
}
/** 微信 iLink 鉴权头。
 * @param token 当前 Bot token。
 * @returns 请求头。
 */
export function weixinHeaders(token: string): Record<string, string> {
  return {
    ...weixinApplicationHeaders(),
    'content-type': 'application/json', AuthorizationType: 'ilink_bot_token', Authorization: `Bearer ${token}`, 'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
  }
}
/** 微信应用请求头，版本值对应 Atlas 0.2.2 客户端。
 * @returns 不含凭据的应用身份头。
 */
export function weixinApplicationHeaders(): Record<string, string> {
  return { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String((0 << 16) | (2 << 8) | 2) }
}
/** 原生 QQ/微信长连接，停止时排空监听和请求。 */
export class NativeConnection {
  private readonly controller = new AbortController()
  private task: Promise<void> | undefined
  private socket: WebSocket | undefined
  /**
   * @param node 已校验节点。
   * @param host 生命周期、凭据和入站回调。
   */
  constructor(private readonly node: ChannelNode, private readonly host: NativeHost) { }
  /** 启动循环；callback 平台无需主动网络连接。 */
  start(): void {
    if (this.node.platform === 'qq_official' || this.node.platform === 'weixin_oc')
      this.task = this.loop()
    else
      this.host.status('waiting-callback')
  }
  /** 请求取消并等待所有连接循环退出。
   * @returns 释放完成。
   */
  async stop(): Promise<void> { this.controller.abort(); this.socket?.terminate(); await this.task }
  private stopping(): boolean { return this.controller.signal.aborted }
  private async loop(): Promise<void> {
    let wait = this.host.retryMinMs
    while (!this.stopping()) {
      try {
        this.host.status('connecting')
        const secrets = await this.host.secrets()
        if (this.node.platform === 'weixin_oc') {
          if (!secrets.bot_token)
            throw new ChannelError('missing-credential')
          await this.pollWeixin(secrets.bot_token)
        }
        else
          await this.connectQq(secrets)
        wait = this.host.retryMinMs
      }
      catch (error: unknown) {
        if (this.stopping())
          break
        const code = error instanceof ChannelError ? error.code : 'connection-failed'
        this.host.status(code === 'missing-credential' || code === 'platform-auth-expired' ? 'waiting-auth' : 'backoff', code)
        if (code === 'platform-auth-expired') return
      }
      try {
        await delay(wait, undefined, {
          signal: this.controller.signal,
        })
      }
      catch (_error: unknown) {
        break
      }
      wait = Math.min(wait * 2, this.host.retryMaxMs)
    }
  }
  private async pollWeixin(token: string): Promise<void> {
    while (!this.stopping()) {
      const result = await platformRequest(this.node.apiOrigin, '/ilink/bot/getupdates', {
        method: 'POST', headers: weixinHeaders(token), body: JSON.stringify({
          base_info: {
            channel_version: 'atlas',
          }, get_updates_buf: this.host.cursor(),
        }),
      }, this.host.requestTimeoutMs, this.controller.signal)
      if (result.ret !== 0 && result.errcode !== 0 && !Array.isArray(result.msgs) && textOf(result.get_updates_buf) === '')
        throw new ChannelError('platform-response-invalid')
      this.host.status('ready')
      const messages = Array.isArray(result.msgs) ? result.msgs : []
      for (const message of messages)
        await this.host.incoming(objectOf(message))
      const cursor = textOf(result.get_updates_buf)
      if (cursor !== '')
        await this.host.saveCursor(cursor)
      if (messages.length === 0)
        await delay(this.host.retryMinMs, undefined, {
          signal: this.controller.signal,
        })
    }
  }
  private async connectQq(secrets: ChannelSecrets): Promise<void> {
    const token = await qqToken(this.node, secrets, this.host.requestTimeoutMs, this.controller.signal)
    const gateway = await platformRequest(this.node.apiOrigin, '/gateway/bot', {
      headers: {
        Authorization: `QQBot ${token}`,
      },
    }, this.host.requestTimeoutMs, this.controller.signal)
    const url = new URL(textOf(gateway.url))
    if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
      throw new ChannelError('invalid-gateway-url')
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url)
      this.socket = socket
      let sequence: number | null = null
      let heartbeat: ReturnType<typeof setInterval> | undefined
      let acknowledged = true
      let failed: Error | undefined
      const close = () =>{  socket.terminate() }
      this.controller.signal.addEventListener('abort', close, {
        once: true,
      })
      const timeout = setTimeout(() => { failed = new ChannelError('gateway-handshake-timeout'); close() }, this.host.requestTimeoutMs)
      const pending = new Set<Promise<void>>()
      socket.on('message', (data) => {
        try {
          const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data
          const payload = parsePlatformJson(bytes.toString('utf8'))
          if (typeof payload.s === 'number')
            sequence = payload.s
          switch (payload.op) {
            case 10: {
              const interval = Number(optionalObject(payload.d).heartbeat_interval)
              if (!Number.isSafeInteger(interval) || interval < 100 || interval > 2147483647)
                throw new ChannelError('invalid-heartbeat')
              socket.send(JSON.stringify({
                op: 2, d: {
                  token: `QQBot ${token}`, intents: (1 << 12) | (1 << 25) | (1 << 30), shard: [0, 1], properties: {
                    $os: process.platform, $browser: 'atlas', $device: 'atlas',
                  },
                },
              }))
              heartbeat = setInterval(() => { if (!acknowledged) {
                failed = new ChannelError('heartbeat-missed')
                close()
                return
              } acknowledged = false; socket.send(JSON.stringify({
                op: 1, d: sequence,
              })) }, interval)
              break
            }
            case 11:
              acknowledged = true
              break
            case 0:
              if (payload.t === 'READY' || payload.t === 'RESUMED') {
                clearTimeout(timeout)
                this.host.status('ready')
              }
              else if (['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE', 'AT_MESSAGE_CREATE', 'DIRECT_MESSAGE_CREATE'].includes(textOf(payload.t))) {
                const task = this.host.incoming({
                  ...objectOf(payload.d), ...(payload.t === 'DIRECT_MESSAGE_CREATE' ? {
                    direct_message: true,
                  } : {}),
                }).catch((_error: unknown) => { this.host.status('error', 'incoming-rejected') }).finally(() => { pending.delete(task) })
                pending.add(task)
              }
              break
            case 7:
            case 9:
              close()
              break
            default: break
          }
        }
        catch (_error: unknown) {
          failed = new ChannelError('invalid-gateway-frame')
          close()
        }
      })
      socket.on('error', () => { failed = new ChannelError('gateway-error') })
      socket.once('close', () => {
        clearTimeout(timeout)
        if (heartbeat !== undefined)
          clearInterval(heartbeat)
        this.controller.signal.removeEventListener('abort', close)
        if (this.socket === socket)
          this.socket = undefined
        void Promise.allSettled([...pending]).then(() => { if (failed)
          reject(failed)
        else
          resolve() })
      })
    })
  }
}
/** 通过平台真实 HTTP 发送文本并返回服务端回执。
 * @param node 入站节点。
 * @param incoming 已验证入站目标。
 * @param text DSH 回复。
 * @param secrets 当前凭据。
 * @param timeoutMs 超时。
 * @param signal 生命周期取消。
 * @param sequence 同一入站消息的 QQ 回复序号，从 1 开始递增；其他平台忽略。
 * @returns JSON 回执。
 */
export async function sendNative(node: ChannelNode,
  incoming: ChannelIncoming,
  text: string,
  secrets: ChannelSecrets,
  timeoutMs: number,
  signal: AbortSignal,
  sequence: number): Promise<string> {
  if (text.trim() === '')
    throw new ChannelError('empty-response')
  if (node.platform === 'weixin_oc') {
    if (!secrets.bot_token || incoming.contextToken === '')
      throw new ChannelError('missing-credential-or-context')
    const result = await platformRequest(node.apiOrigin, '/ilink/bot/sendmessage', {
      method: 'POST', headers: weixinHeaders(secrets.bot_token), body: JSON.stringify({
        base_info: {
          channel_version: 'atlas',
        }, msg: {
          from_user_id: '', to_user_id: incoming.target, client_id: randomUUID(), message_type: 2, message_state: 2, context_token: incoming.contextToken, item_list: [{
            type: 1, text_item: {
              text,
            },
          }],
        },
      }),
    }, timeoutMs, signal)
    return JSON.stringify({
      transport: 'weixin-http', messageId: textOf(result.message_id), accepted: true,
    })
  }
  if (node.platform === 'wecom_ai_bot')
    throw new ChannelError('callback-response-required')
  const token = await qqToken(node, secrets, timeoutMs, signal)
  const target = encodeURIComponent(incoming.target)
  const path = incoming.scene === 'group' ? `/v2/groups/${target}/messages` : incoming.scene === 'private' ? `/v2/users/${target}/messages` : incoming.scene === 'guild-dm' ? `/dms/${target}/messages` : `/channels/${target}/messages`
  const result = await platformRequest(node.apiOrigin, path, {
    method: 'POST', headers: {
      'content-type': 'application/json', Authorization: `QQBot ${token}`,
    }, body: JSON.stringify({
      content: text, msg_type: 0, msg_id: incoming.messageId, msg_seq: sequence,
    }),
  }, timeoutMs, signal)
  const id = textOf(result.id ?? optionalObject(result.message).id)
  if (id === '')
    throw new ChannelError('platform-receipt-missing')
  return JSON.stringify({
    transport: 'qq-http', messageId: id,
  })
}
