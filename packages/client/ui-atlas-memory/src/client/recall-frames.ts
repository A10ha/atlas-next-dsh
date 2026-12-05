/** 将有效记忆快照绑定到实际生成回答的步骤，不因重绘重读会话。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { atlasRecallEvidence } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'

interface Frame { seq: number; rows: ReturnType<typeof atlasRecallEvidence> }
interface AnswerFrame extends Frame { messageId: MessageId }
declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationStepDataMap {
    /** 本步正式回答的序号及其生成时仍有效的记忆快照。 */
    'atlas-recall-answer': AnswerFrame
  }
}
const isRecall = (source: { kind: string }): boolean => source.kind === 'atlas-memory'
const frames: ConversationNodeDefinition<Frame> = {
  kind: 'atlas-recall-frame',
  match: event => event.type === 'user/message' && isRecall(event.data.source) ||
    'surfaceOp' in event && typeof event.surfaceOp === 'object' ? { id: String(event.seq), role: 'start' } : null,
  start: (_, { event }, reader) => {
    if (event.type === 'user/message' && isRecall(event.data.source)) return { seq: event.seq,
      rows: atlasRecallEvidence(event.data.source, event.data.content.flatMap(p => p.type === 'text' ? [p.text] : []).join('\n')) }
    const prior = reader.previous<Frame>('atlas-recall-frame')?.state
    if (prior && 'surfaceOp' in event && typeof event.surfaceOp === 'object' &&
      (prior.seq < event.surfaceOp.startSeq || prior.seq > event.surfaceOp.endSeq)) return prior
    return { seq: event.seq, rows: [] }
  },
  update: context => context.state,
}
const answers: ConversationNodeDefinition<AnswerFrame> = {
  kind: 'atlas-recall-answer',
  match: event => event.type === 'assistant/message' && event.surfaceOp === 'append' ? { id: String(event.seq), role: 'start' } : null,
  start: (_, { event }, reader) => {
    if (event.type !== 'assistant/message') throw new Error('缺少回答记录')
    return { seq: event.seq, messageId: event.data.message.id, rows: reader.previous<Frame>('atlas-recall-frame')?.state.rows ?? [] }
  },
  update: context => context.state,
  buildLocationData: ({ start, state }, scope, previous) => {
    if (scope !== 'step' || start?.location.kind !== 'step' || !state?.rows.length) return null
    if (previous?.kind === 'step' && previous.key === 'atlas-recall-answer' && previous.value === state) return previous
    return { kind: 'step', turn: start.location.turn.turn, step: start.location.step.step, key: 'atlas-recall-answer', value: state }
  },
}
/** 发布聊天回执使用的步骤依据；没有来源时不发布。
 * @param ctx 提供会话事件定义注册的客户端上下文。
 */
export function registerRecallFrames(ctx: Context): void {
  ctx.uiConversation.events.register(frames)
  ctx.uiConversation.events.register(answers)
}
