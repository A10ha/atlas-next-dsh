/** 将一次权限决定绑定到已认证的 Bot 节点、会话和发起人。 */
import { randomUUID } from 'node:crypto'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval/types'
import type { ChannelIncoming, ChannelNodeId } from './types.ts'

type ApprovalId = Branded<'AtlasChannelApprovalId'>
interface PendingApproval {
  nodeId: ChannelNodeId
  incoming: ChannelIncoming
  answer: (outcome: ApprovalOutcome, reply: ChannelIncoming) => void
}

/**
 * 识别审批控制消息，包括缺失或错误的编号，避免它排在正在等待的任务后。
 * @param text 平台消息正文。
 * @returns 是否属于确认或拒绝指令。
 */
export function isApprovalReply(text: string): boolean {
  return /^(?:确认|拒绝|\/approve|\/reject)(?:\s|$)/iu.test(text.trim())
}

/** 每个渠道服务实例持有自己的临时审批；重启后旧编号失效。 */
export class ChannelApprovals {
  private readonly pending = new Map<ApprovalId, PendingApproval>()

  /**
   * 发送权限说明，等待同一发起人确认或拒绝；发送失败、取消和超时均不授权。
   * @param request 身份、说明、时限、实际投递方法及接收有效回复的回调。
   * @returns 原生审批结果，仅 allowed-once 允许本次操作。
   */
  async ask(request: {
    nodeId: ChannelNodeId
    incoming: ChannelIncoming
    detail: string
    timeoutMs: number
    signal: AbortSignal
    send: (text: string, signal: AbortSignal) => Promise<string>
    onReply: (incoming: ChannelIncoming) => void
  }): Promise<ApprovalOutcome> {
    if (request.signal.aborted) return 'cancelled'
    const id = brandString<ApprovalId>(randomUUID())
    const controller = new AbortController()
    let resolveDecision!: (outcome: ApprovalOutcome) => void
    const decision = new Promise<ApprovalOutcome>((resolve) => { resolveDecision = resolve })
    const settle = (outcome: ApprovalOutcome, reply?: ChannelIncoming): void => {
      if (!this.pending.delete(id)) return
      if (reply !== undefined) request.onReply(reply)
      resolveDecision(outcome)
    }
    this.pending.set(id, { nodeId: request.nodeId, incoming: request.incoming, answer: settle })
    const cancel = (): void => { settle('cancelled'); controller.abort() }
    request.signal.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(cancel, request.timeoutMs)
    try {
      await request.send(`权限审批（仅本次）\n${request.detail}\n\n请复制以下一条指令回复：\n确认 ${id}\n拒绝 ${id}\n\n有效期：${Math.ceil(request.timeoutMs / 1000)} 秒；超时或取消不会执行。`, controller.signal)
      const outcome = await decision
      return controller.signal.aborted ? 'cancelled' : outcome
    }
    catch (_error: unknown) {
      // 投递结果未确认时，即使已收到回复也不放行操作。
      return controller.signal.aborted ? 'cancelled' : 'unavailable'
    }
    finally {
      clearTimeout(timer)
      request.signal.removeEventListener('abort', cancel)
      this.pending.delete(id)
      controller.abort()
    }
  }

  /**
   * 原子消费一个仍有效且身份完全匹配的回复，重复或越权回复不改变审批。
   * @param nodeId 已认证的源节点。
   * @param incoming 已准入并完成去重的平台消息。
   * @returns 是否接受了本次决定。
   */
  respond(nodeId: ChannelNodeId, incoming: ChannelIncoming): boolean {
    const match = /^(确认|拒绝|\/approve|\/reject)\s+([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/iu.exec(incoming.text.trim())
    const command = match?.[1]
    const token = match?.[2]
    if (command === undefined || token === undefined) return false
    const id = brandString<ApprovalId>(token.toLowerCase())
    const pending = this.pending.get(id)
    if (pending === undefined || pending.nodeId !== nodeId
      || pending.incoming.conversation !== incoming.conversation || pending.incoming.sender !== incoming.sender
      || pending.incoming.scene !== incoming.scene || pending.incoming.target !== incoming.target) return false
    pending.answer(['确认', '/approve'].includes(command.toLowerCase()) ? 'allowed-once' : 'rejected', incoming)
    return true
  }
}
