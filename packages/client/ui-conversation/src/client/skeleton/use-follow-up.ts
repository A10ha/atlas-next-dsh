/** 空闲会话的模型追问，只在所属轮次内供输入框使用。 */
import { useEffect, useState } from 'react'
import type { TurnOutlineEntry } from '@deepseek-ai/dsh-session-turn-outline/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerBarInjected } from '../contract/slots.ts'

/**
 * 找到当前输入框可以请求建议的轮次。
 * @param outline - 按时间排列的会话轮次摘要。
 * @returns 最近轮次含完整问答且此前已有问答时，返回最近轮次。
 */
export function followUpTurn(outline: readonly TurnOutlineEntry[] | undefined): number | undefined {
  const latest = outline?.at(-1)
  if (!outline || !latest?.prompt || !latest.response) return undefined
  const previous = outline.findLast(entry => entry.turn < latest.turn && entry.prompt !== '' && entry.response !== '')
  return previous ? latest.turn : undefined
}

/**
 * 随会话和轮次取消请求，只向输入框提供仍然相关的回复。
 * @param sessionId - 当前输入框所属会话。
 * @param turn - 可请求建议的轮次；忙碌或不可编辑时为空。
 * @param request - 向注册的提供方请求追问。
 * @returns 属于当前会话和轮次的一条建议。
 */
export function useFollowUp(
  sessionId: SessionId | undefined, turn: number | undefined, request: ComposerBarInjected['requestFollowUp'],
): { turn: number; text: string } | undefined {
  const [suggestion, setSuggestion] = useState<{ sessionId: SessionId; turn: number; text: string }>()
  useEffect(() => {
    setSuggestion(undefined)
    if (sessionId === undefined || turn === undefined || !request) return
    const controller = new AbortController()
    void request(sessionId, turn, controller.signal).then((text) => {
      if (!controller.signal.aborted && text) setSuggestion({ sessionId, turn, text })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) console.warn('[conversation] Follow-up suggestion unavailable', error)
    })
    return () => { controller.abort() }
  }, [sessionId, turn, request])
  return suggestion && suggestion.sessionId === sessionId && suggestion.turn === turn ? suggestion : undefined
}
