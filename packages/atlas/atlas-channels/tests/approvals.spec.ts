/** 审批身份、单次消费、投递确认和取消保证。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ChannelApprovals, isApprovalReply } from '../src/approvals.ts'
import type { ChannelIncoming, ChannelNodeId } from '../src/types.ts'

const controllers: AbortController[] = []
afterEach(() => { for (const controller of controllers.splice(0)) controller.abort(); vi.useRealTimers() })
const nodeId = brandString<ChannelNodeId>('test-node')
const incoming: ChannelIncoming = { messageId: 'request', conversation: 'group:room', sender: 'owner', text: '执行操作', scene: 'group', target: 'room', contextToken: '' }
function setup(send = vi.fn(async (_text: string, _signal: AbortSignal) => 'receipt')) {
  const approvals = new ChannelApprovals()
  const controller = new AbortController(); controllers.push(controller)
  const onReply = vi.fn()
  const result = approvals.ask({ nodeId, incoming, detail: '写入测试文件', timeoutMs: 1000, signal: controller.signal, send, onReply })
  const token = /确认 ([\da-f-]{36})/u.exec(send.mock.calls[0]?.[0] ?? '')?.[1]
  expect(token).toBeDefined()
  const reply = { ...incoming, messageId: 'answer', text: `确认 ${token}` }
  return { approvals, controller, result, onReply, token, reply }
}
describe('Bot permission decisions', () => {
  it.each(['确认', '拒绝', '/approve', '/reject'])('accepts %s only once', async (command) => {
    const h = setup()
    expect(h.approvals.respond(nodeId, { ...h.reply, text: `${command} ${h.token}` })).toBe(true)
    expect(await h.result).toBe(command === '确认' || command === '/approve' ? 'allowed-once' : 'rejected')
    expect(h.approvals.respond(nodeId, h.reply)).toBe(false)
    expect(h.onReply).toHaveBeenCalledOnce()
  })
  it('rejects another node, conversation, sender, scene, target and malformed commands', async () => {
    const h = setup()
    expect(h.approvals.respond(brandString<ChannelNodeId>('another-node'), h.reply)).toBe(false)
    for (const patch of [{ conversation: 'other' }, { sender: 'other' }, { scene: 'private' as const }, { target: 'other' }, { text: '确认' }, { text: `确认 ${h.token} extra` }]) {
      expect(h.approvals.respond(nodeId, { ...h.reply, ...patch })).toBe(false)
    }
    expect(h.onReply).not.toHaveBeenCalled()
    expect(h.approvals.respond(nodeId, h.reply)).toBe(true)
    expect(await h.result).toBe('allowed-once')
  })
  it('does not grant before the platform receipt or after a failed prompt send', async () => {
    let complete!: (receipt: string) => void
    const h = setup(vi.fn((_text: string, _signal: AbortSignal) => new Promise<string>((resolve) => { complete = resolve })))
    expect(h.approvals.respond(nodeId, h.reply)).toBe(true)
    let settled = false
    void h.result.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    complete('receipt')
    expect(await h.result).toBe('allowed-once')
    const failed = setup(vi.fn(async (_text: string, _signal: AbortSignal) => { throw new Error('delivery failed') }))
    failed.approvals.respond(nodeId, failed.reply)
    expect(await failed.result).toBe('unavailable')
  })
  it.each(['cancel', 'timeout'])('invalidates the token after %s', async (mode) => {
    vi.useFakeTimers()
    const h = setup()
    if (mode === 'cancel') h.controller.abort()
    else await vi.advanceTimersByTimeAsync(1000)
    expect(await h.result).toBe('cancelled')
    expect(h.approvals.respond(nodeId, h.reply)).toBe(false)
    expect(h.onReply).not.toHaveBeenCalled()
  })
  it('does not grant a consumed reply after its request was cancelled', async () => {
    const h = setup()
    expect(h.approvals.respond(nodeId, h.reply)).toBe(true)
    h.controller.abort()
    expect(await h.result).toBe('cancelled')
  })
  it('recognizes incomplete decisions without consuming ordinary conversation', () => {
    for (const text of ['确认', '拒绝 wrong', '/approve id', '/reject']) expect(isApprovalReply(text)).toBe(true)
    for (const text of ['确认需求是否可行', 'approve the plan later', '普通问题']) expect(isApprovalReply(text)).toBe(false)
  })
})
