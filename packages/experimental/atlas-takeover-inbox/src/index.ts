/** 原版 DSH 的人工接管收件箱适配。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

const kind = 'plugin:atlas-takeover-inbox/parked'
const checkpoint = z.object({ sessionId: z.string(), ids: z.array(z.string()) })
const stateSchema = z.object({
  queue: z.array(z.custom<UserMessage>(isNativeInput)),
  parked: z.array(z.custom<UserMessage>(isNativeInput)),
  parkedFor: z.string().nullable(),
})

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** 正常释放时由 Atlas 接手保留的原生输入身份。 */
    'plugin:atlas-takeover-inbox/parked': z.infer<typeof checkpoint>
  }
}

function isNativeInput(input: unknown): boolean {
  return input !== null && typeof input === 'object' && 'id' in input && typeof input.id === 'string'
    && 'role' in input && input.role === 'user' && 'content' in input && Array.isArray(input.content)
    && 'source' in input && input.source !== null && typeof input.source === 'object'
}

/** 在 Agent 和 Bot 服务退出前转移人工接管的待处理消息。 */
export const inject = ['atlasChannels', 'agents', 'agentLoop', 'sessionController', 'sessionProjections']

/** @param ctx 原版 Host 上下文。 */
export async function apply(ctx: Context): Promise<void> {
  const state = await ctx.sessionProjections.register({
    key: 'atlas-takeover-inbox', stateVersion: 1, stateSchema,
    init: () => ({ queue: [], parked: [], parkedFor: null }),
    apply(previous, event) {
      const record = pluginRecordOf(event)
      if (record?.type === kind) {
        const cut = checkpoint.parse(record.data)
        const ids = new Set(cut.ids)
        return { ...previous, parkedFor: cut.sessionId, parked: previous.queue.filter(message => ids.has(message.id)) }
      }
      if (event.type === 'agent/inbox/spliced' && event.data.target === 'next-turn') {
        const { start, removedCount = 0, inserted } = event.data
        const queue = previous.queue.toSpliced(start, removedCount, ...inserted)
        if (previous.parked.length === 0 || inserted.length === 0) return { ...previous, queue }
        const insertedIds = new Set(inserted.map(message => message.id))
        return { ...previous, queue, parked: previous.parked.filter(message => !insertedIds.has(message.id)) }
      }
      return previous
    },
  })
  ctx.effect(() => () => state.dispose())
  function belongs(agent: Agent, message: UserMessage): boolean {
    const { source } = message
    if (source.kind !== 'atlas-channel') return false
    return ctx.atlasChannels.catalog().bindings.some(binding => binding.mode === 'desktop'
      && binding.sessionId === agent.id && binding.sourceNodeId === source.nodeId && binding.conversation === source.conversation)
  }
  ctx.on('agent/created', ({ agent, source }) => {
    if (source !== 'resume') return undefined
    const saved = state.stateOf(agent.session)
    if (saved.parkedFor !== agent.id || saved.parked.length === 0) return undefined
    const existing = new Set([...agent.inbox.nextTurn, ...agent.inbox.nextStep].map(message => message.id))
    const pending = saved.parked.filter(message => belongs(agent, message) && !existing.has(message.id))
    if (pending.length > 0) agent.inbox.splice('next-turn', 0, 0, pending)
    appendPluginRecord(agent.session, kind, { sessionId: agent.id, ids: [] })
    return undefined
  })
  ctx.effect(() => () => {
    for (const agent of ctx.agents.list()) {
      const queue = agent.inbox.nextTurn
      const parked = queue.filter(message => belongs(agent, message))
      if (parked.length === 0) continue
      const ids = new Set(parked.map(message => message.id))
      // 同步转移，避免在保存和撤下之间接收另一次原生队列编辑。
      appendPluginRecord(agent.session, kind, { sessionId: agent.id, ids: [...ids] })
      agent.inbox.splice('next-turn', 0, queue.length, queue.filter(message => !ids.has(message.id)))
    }
  })
}
