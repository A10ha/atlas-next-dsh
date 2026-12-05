/** 当前入站主体投影；生成上下文不会替换本人，更新外部消息立即撤销本人依据。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
interface CurrentIntent { id: string; seq: number; text: string; owner: boolean }
interface IntentState { current: CurrentIntent | null }
function generated(source: { kind: string }): boolean {
  if (source.kind === 'user') return false
  if (source.kind === 'atlas-memory' || source.kind === 'compact-checkpoint') return true
  const form: unknown = Reflect.get(source, 'form')
  return form === 'instructions' || form === 'catalog' || form === 'snapshot' || form === 'notice' || form === 'recall'
}
function owner(source: { kind: string }): boolean {
  if (source.kind !== 'user') return false
  const principal: unknown = Reflect.get(source, 'principal')
  return principal === undefined || typeof principal === 'object' && principal !== null && Reflect.get(principal, 'kind') === 'owner'
}
/**
 * 注册固定大小的当前主体投影，历史恢复不发起审核或恢复授权。
 * @param ctx 原生投影注册能力。
 * @returns 只读取当前自有本人依据的函数，外部或继承消息返回空。
 * @internal
 */
export async function createIntentReader(ctx: Context): Promise<(session: Session) => CurrentIntent | null> {
  const projection = await ctx.sessionProjections.register({ key: 'atlasApprovalIntent', stateVersion: 1,
    stateSchema: z.object({ current: z.object({ id: z.string(), seq: z.number(), text: z.string(), owner: z.boolean() }).nullable() }),
    init: (): IntentState => ({ current: null }),
    apply: (state, event) => event.type !== 'user/message' || generated(event.data.source) ? state :
      { current: { id: event.data.id, seq: event.seq, owner: owner(event.data.source),
        text: event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') } },
  })
  return (session) => {
    const current = projection.stateOf(session).current
    return current !== null && current.owner && current.text.trim() !== '' && current.seq >= session.inheritedEventCount &&
      session.header.origin !== 'subagent' ? current : null
  }
}
