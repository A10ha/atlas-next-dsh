/** 来源从原生日志解析；投影只保留当前真实消息，不扫描完整历史作授权。 @module */
import { atlasRecallEvidence } from './recall-evidence.ts'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import { isAppendSurfaceEvent, isReplacementSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { AtlasMemorySourceId, MemoryEvidenceRef, MemoryScope } from './types.ts'

/** RPC 非本人主体即使使用 user 角色也没有本人的知识权限。
 * @param source 原生消息来源。
 * @returns 是否为本地主人输入。
 */
export function isOwnerMemorySource(source: { kind: string }): boolean {
  if (source.kind !== 'user') return false
  const principal: unknown = Reflect.get(source, 'principal')
  return principal === undefined || typeof principal === 'object' && principal !== null && Reflect.get(principal, 'kind') === 'owner'
}
/** 原生上下文声明不会替代入站主体；relay 和未知外部来源不在此集合。
 * @param source 持久消息来源。
 * @returns 是否为明确生成的运行上下文。
 */
export function isGeneratedMemoryContext(source: { kind: string }): boolean {
  if (source.kind === 'user') return false
  if (source.kind === 'atlas-memory' || source.kind === 'compact-checkpoint') return true
  const form: unknown = Reflect.get(source, 'form')
  return form === 'instructions' || form === 'catalog' || form === 'snapshot' || form === 'notice' || form === 'recall'
}
/** 一条已核对原文及来源时间，不由模型填写。 */
export interface ResolvedMemorySource { ref: MemoryEvidenceRef; title: string; text: string; scope: MemoryScope; at: number }
/** 单条回答与其本人输入，引用既有知识时附带该轮实际显示的原文。 */
export interface AnswerLearningSource {
  answer: string
  text: string
  scope: MemoryScope
  answerRef: Extract<MemoryEvidenceRef, { kind: 'conversation' }>
  ref: Extract<MemoryEvidenceRef, { kind: 'conversation' }>
  recalled: { id: string; revision: number; text: string }[]
}
interface CurrentMessage { id: string; seq: number; time: number; text: string; owner: boolean }
interface AuthorityState { current: CurrentMessage | null }
const textOf = (content: readonly ContentBlock[]): string =>
  content.filter(block => block.type === 'text').map(block => block.text).join('\n')
/** 原始消息 ID 在 fork 内不变，因此不会增加独立支撑。
 * @param kind 原始来源类别。
 * @param id 原始消息或素材标识。
 * @returns 最小稳定身份。
 */
export function memorySourceId(kind: 'conversation' | 'material', id: string): AtlasMemorySourceId {
  return createHash('sha256').update(JSON.stringify([kind, id])).digest('hex') as AtlasMemorySourceId
}
/** 版本指纹只绑定实际原文，不保留被遗忘正文。
 * @param value 已核对原文。
 * @returns 内容版本。
 */
export function memorySourceVersion(value: string): string { return createHash('sha256').update(value).digest('hex') }
/** 当前消息的授权及后台精确来源解析，注册生命周期由调用方持有。 */
export class MemorySources {
  private constructor(private readonly ctx: Context, private readonly projection: ProjectionHandle<AuthorityState>,
    private readonly excludedSession: (id: SessionId) => boolean) {}
  /** 注册固定大小当前消息投影。
   * @param ctx 原生 Session 与 Projection 服务。
   * @param excludedSession 学习、验证或决策 Session 的排除判断。
   * @returns 已就绪的来源读取器。
   */
  static async create(ctx: Context, excludedSession: (id: SessionId) => boolean): Promise<MemorySources> {
    const projection = await ctx.sessionProjections.register({ key: 'atlasMemoryAuthority', stateVersion: 1,
      stateSchema: z.object({ current: z.object({ id: z.string(), seq: z.number(), time: z.number(), text: z.string(),
        owner: z.boolean() }).nullable() }),
      init: (): AuthorityState => ({ current: null }),
      apply: (state, event) => event.type !== 'user/message' || isGeneratedMemoryContext(event.data.source) ? state :
        { current: { id: event.data.id, seq: event.seq, time: event.time, text: textOf(event.data.content),
          owner: isOwnerMemorySource(event.data.source) } },
    })
    return new MemorySources(ctx, projection, excludedSession)
  }
  /** 只接受当前本人消息，继承前缀或子 Agent 不提供管理授权。
   * @param session 工具真实所属 Session。
   * @returns 当前来源，无授权则为空。
   */
  current(session: Session): ResolvedMemorySource | null {
    const current = this.projection.stateOf(session).current
    if (current === null || !current.owner || current.seq < session.inheritedEventCount ||
      session.header.origin === 'subagent' || this.excludedSession(session.id)) return null
    return { ref: { kind: 'conversation', id: memorySourceId('conversation', current.id), version: memorySourceVersion(current.text),
      sessionId: session.id, messageId: current.id as MessageId, seq: current.seq as SessionSeq },
    title: 'User instruction', text: current.text, scope: this.scope(session.header.cwd, session.id), at: current.time }
  }
  /** 判断下一模型请求的消息主体，外部联系人不读取本人的库。
   * @param session 所属 Session。
   * @param pending 本步待写入的真实用户消息。
   * @returns 是否有本人主体。
   */
  owner(session: Session, pending: readonly { source: { kind: string } }[] = []): boolean {
    if (this.excludedSession(session.id)) return false
    const latest = pending.filter(message => !isGeneratedMemoryContext(message.source)).at(-1)
    return latest === undefined ? this.projection.stateOf(session).current?.owner === true : isOwnerMemorySource(latest.source)
  }
  /** 读取确切已持久本人消息，拒绝 fork 继承前缀及外部来源。
   * @param sessionId 权威 Session 身份。
   * @param messageId 原始用户消息身份。
   * @returns 真实可学习来源，不存在或不合格则为空。
   */
  async conversation(sessionId: SessionId, messageId: MessageId): Promise<ResolvedMemorySource | null> {
    if (this.excludedSession(sessionId)) return null
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined && !await this.ctx.sessions.flush(live)) return null
    const handle = await this.ctx.sessionPersistence.open(sessionId, 'read')
    try {
      if (handle.header.origin === 'subagent') return null
      const { events } = await handle.read()
      const event = events.find(value => value.type === 'user/message' && value.data.id === messageId)
      if (event?.type !== 'user/message' || !isOwnerMemorySource(event.data.source) || event.seq < handle.inheritedEventCount) return null
      const text = textOf(event.data.content)
      return { ref: { kind: 'conversation', id: memorySourceId('conversation', messageId), version: memorySourceVersion(text),
        sessionId, messageId, seq: event.seq }, title: 'User message', text,
      scope: this.scope(handle.header.cwd, sessionId), at: event.time }
    } finally { await handle.close() }
  }
  /** 读取所选正式回答、对应的本人输入和该轮实际出现的记忆引用。
   * @param sessionId 反馈所属会话。
   * @param messageId 选中的回答。
   * @returns 本轮获准原文，继承、外部和内部任务会话返回空。
   */
  async answer(sessionId: SessionId, messageId: MessageId): Promise<AnswerLearningSource | null> {
    if (this.excludedSession(sessionId)) return null
    const live = this.ctx.sessions.get(sessionId)
    if (live && !await this.ctx.sessions.flush(live)) return null
    const handle = await this.ctx.sessionPersistence.open(sessionId, 'read')
    try {
      if (handle.header.origin === 'subagent') return null
      const { events } = await handle.read(handle.inheritedEventCount)
      const index = events.findIndex(event => event.type === 'assistant/message' && event.data.message.id === messageId && isAppendSurfaceEvent(event))
      const answer = events[index]
      if (answer?.type !== 'assistant/message') return null
      if (events.some(event => event.seq > answer.seq && isReplacementSurfaceEvent(event) &&
        event.surfaceOp.startSeq <= answer.seq && answer.seq <= event.surfaceOp.endSeq)) return null
      const preceding = events.slice(0, index)
      const user = preceding.findLast(event => event.type === 'user/message' && !isGeneratedMemoryContext(event.data.source))
      if (user?.type !== 'user/message' || !isAppendSurfaceEvent(user) || !isOwnerMemorySource(user.data.source)) return null
      const text = textOf(user.data.content)
      const recalled = preceding.findLast(event => event.type === 'user/message' && event.data.source.kind === 'atlas-memory')
      const source = recalled?.type === 'user/message' && !preceding.some(event => event.seq > recalled.seq &&
        isReplacementSurfaceEvent(event) && event.surfaceOp.startSeq <= recalled.seq && recalled.seq <= event.surfaceOp.endSeq)
        ? recalled : null
      const answerText = textOf(answer.data.message.content)
      return { answer: answerText, text, answerRef: { kind: 'conversation', id: memorySourceId('conversation', messageId),
        version: memorySourceVersion(answerText), sessionId, messageId, seq: answer.seq } satisfies MemoryEvidenceRef,
      scope: this.scope(handle.header.cwd, sessionId),
      ref: { kind: 'conversation', id: memorySourceId('conversation', user.data.id), version: memorySourceVersion(text),
        sessionId, messageId: user.data.id, seq: user.seq } satisfies MemoryEvidenceRef,
      recalled: source?.data.source.kind === 'atlas-memory'
        ? atlasRecallEvidence(source.data.source, textOf(source.data.content)) : [] }
    } finally { await handle.close() }
  }
  /** 当前教学可以引用紧邻本人指令之前的回答，不能把回答当成本人授权。
   * @param session 实际所属会话。
   * @returns 上一条有效正式回答及其真实依据。
   */
  async previousAnswer(session: Session): Promise<AnswerLearningSource | null> {
    const current = this.current(session)
    if (current?.ref.kind !== 'conversation' || !await this.ctx.sessions.flush(session)) return null
    const handle = await this.ctx.sessionPersistence.open(session.id, 'read')
    let messageId: MessageId | undefined
    try {
      const { events } = await handle.read(handle.inheritedEventCount, Math.max(0, current.ref.seq - handle.inheritedEventCount))
      const answer = events.findLast(event => event.type === 'assistant/message' && isAppendSurfaceEvent(event))
      if (answer?.type === 'assistant/message') messageId = answer.data.message.id
    } finally { await handle.close() }
    return messageId === undefined ? null : this.answer(session.id, messageId)
  }
  /** 读取捕获游标之后的本人新消息，不自动安排模型任务。
   * @param sessionId 原生会话。
   * @param request 游标、许可时间、恢复水位、批次上限与逐条资格检查。
   * @returns 按事件顺序排列的消息标识。
   */
  async pending(sessionId: SessionId, request: { afterSeq: number
    since: number
    beforeSeq: number
    limit: number
    maxChars: number
    accept(text: string, ref: MemoryEvidenceRef): boolean }): Promise<MessageId[]> {
    if (this.excludedSession(sessionId)) return []
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined && !await this.ctx.sessions.flush(live)) return []
    const handle = await this.ctx.sessionPersistence.open(sessionId, 'read')
    try {
      if (handle.header.origin === 'subagent') return []
      const start = Math.max(request.afterSeq + 1, handle.inheritedEventCount)
      const { events } = await handle.read(start, Number.isFinite(request.beforeSeq) ? Math.max(0, request.beforeSeq - start) : undefined)
      const ids: MessageId[] = []; let chars = 0
      for (const event of events) {
        if (event.type !== 'user/message' || !isOwnerMemorySource(event.data.source) || event.time <= request.since) continue
        const text = textOf(event.data.content)
        const ref: MemoryEvidenceRef = { kind: 'conversation', id: memorySourceId('conversation', event.data.id),
          version: memorySourceVersion(text), sessionId, messageId: event.data.id, seq: event.seq }
        if (!request.accept(text, ref)) continue
        if (chars + text.length > request.maxChars) break
        ids.push(event.data.id); chars += text.length
        if (ids.length >= request.limit) break
      }
      return ids
    } finally { await handle.close() }
  }
  private scope(cwd: string | undefined, sessionId: SessionId): MemoryScope {
    return cwd ? { kind: 'project', key: cwd } : { kind: 'session', key: sessionId }
  }
}
