/** 来源权限使用真实Session与共享投影，I/O失败仅替换公开服务方法。 */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, buildForkSeed } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { MemorySources, isGeneratedMemoryContext, isOwnerMemorySource } from '../src/sources.ts'
import { boot, freshRoot } from './harness.ts'

function message(session: Session, text: string, turn = 1, external = false): MessageId {
  session.append('turn/start', { turn })
  const value = createUserMessage({ source: external ? { kind: 'user', principal: { kind: 'guest' } } : { kind: 'user' },
    content: [{ type: 'text', text }] })
  session.append('user/message', value, { surfaceOp: 'append' })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
  return value.id
}
const request = { afterSeq: -1, beforeSeq: Number.POSITIVE_INFINITY, since: 0, limit: 10, maxChars: 1000, accept: () => true }

it('distinguishes owner principals and generated forms without trusting a user-supplied form', () => {
  for (const source of [{ kind: 'user', principal: { kind: 'owner' } }, { kind: 'user' }]) expect(isOwnerMemorySource(source)).toBe(true)
  for (const source of [{ kind: 'model' }, { kind: 'user', principal: null }, { kind: 'user', principal: 'owner' },
    { kind: 'user', principal: { kind: 'guest' } }]) expect(isOwnerMemorySource(source)).toBe(false)
  const suppliedForm = { kind: 'user', form: 'snapshot' }
  expect(isGeneratedMemoryContext(suppliedForm)).toBe(false)
  for (const source of [{ kind: 'atlas-memory' }, { kind: 'compact-checkpoint' }, ...['instructions', 'catalog', 'snapshot',
    'notice', 'recall'].map(form => ({ kind: 'runtime', form }))]) expect(isGeneratedMemoryContext(source)).toBe(true)
  const relay = { kind: 'relay', form: 'untrusted' }
  expect(isGeneratedMemoryContext(relay)).toBe(false)
})

it('resolves session and project sources while excluding internal and external authority', async () => {
  const root = await freshRoot(); const { ctx } = await boot(root)
  const excluded = new Set<SessionId>(); const sources = await MemorySources.create(ctx, id => excluded.has(id))
  const bare = ctx.sessions.create(SessionId('bare-personal'))
  message(bare, '个人范围授权')
  expect(sources.current(bare)?.scope).toEqual({ kind: 'session', key: bare.id })
  const handle = await ctx.agents.create({ sessionId: SessionId('personal-source'), agentOptions: { provider: 'controlled', model: 'test' } })
  const personal = handle.agent.session
  expect(sources.current(personal)).toBeNull(); expect(sources.owner(personal)).toBe(false)
  const id = message(personal, '本人明确安排')
  expect(sources.current(personal)).toMatchObject({ text: '本人明确安排' })
  expect(sources.owner(personal)).toBe(true)
  expect(await sources.conversation(personal.id, id)).toMatchObject({ text: '本人明确安排' })
  expect(await sources.conversation(personal.id, brandString<MessageId>('absent'))).toBeNull()
  expect(await sources.pending(personal.id, request)).toEqual([id])
  expect(await sources.pending(personal.id, { ...request, beforeSeq: 0 })).toEqual([])
  expect(await sources.pending(personal.id, { ...request, maxChars: 0 })).toEqual([])
  expect(await sources.pending(personal.id, { ...request, accept: () => false })).toEqual([])
  expect(await sources.pending(personal.id, { ...request, since: Number.MAX_SAFE_INTEGER })).toEqual([])
  excluded.add(personal.id)
  expect(sources.current(personal)).toBeNull(); expect(sources.owner(personal, [{ source: { kind: 'user' } }])).toBe(false)
  expect(await sources.conversation(personal.id, id)).toBeNull(); expect(await sources.pending(personal.id, request)).toEqual([])
  excluded.delete(personal.id)
  const external = message(personal, '外部联系人', 2, true)
  expect(sources.current(personal)).toBeNull(); expect(sources.owner(personal)).toBe(false)
  expect(await sources.conversation(personal.id, external)).toBeNull()
  const pendingOwner = [{ source: { kind: 'user', principal: { kind: 'owner' } } }]
  expect(sources.owner(personal, pendingOwner)).toBe(true)
  const projectHandle = await ctx.agents.create({ sessionId: SessionId('project-source'), meta: { cwd: root },
    agentOptions: { provider: 'controlled', model: 'test' } })
  const project = projectHandle.agent.session
  const projectId = message(project, '项目安排')
  expect(sources.current(project)?.scope).toEqual({ kind: 'project', key: root })
  expect((await sources.conversation(project.id, projectId))?.scope).toEqual({ kind: 'project', key: root })
})

it('refuses inherited and subagent messages and contains a failed live flush', async ({ onTestFinished }) => {
  const { ctx } = await boot(await freshRoot())
  const sources = await MemorySources.create(ctx, () => false)
  const parentHandle = await ctx.agents.create({ sessionId: SessionId('parent-source'), agentOptions: { provider: 'controlled', model: 'test' } })
  const parent = parentHandle.agent.session; const id = message(parent, '原始本人消息')
  expect(await ctx.sessions.flush(parent)).toBe(true)
  const events = parent.snapshotEvents(); const last = events.at(-1)
  if (last === undefined) throw new Error('Expected parent history')
  const forkHandle = await ctx.agents.create({ sessionId: SessionId('fork-source'), seed: buildForkSeed(events, last.seq),
    inheritedEventCount: SessionLogOffset(events.length), meta: { isSeeded: true, parentSession: parent.id },
    agentOptions: { provider: 'controlled', model: 'test' } })
  const fork = forkHandle.agent.session
  expect(sources.current(fork)).toBeNull()
  expect(await sources.conversation(fork.id, id)).toBeNull(); expect(await sources.pending(fork.id, request)).toEqual([])
  const childHandle = await ctx.agents.create({ sessionId: SessionId('subagent-source'), meta: { origin: 'subagent' },
    agentOptions: { provider: 'controlled', model: 'test' } })
  const child = childHandle.agent.session
  const childMessage = message(child, '子Agent消息')
  expect(sources.current(child)).toBeNull()
  expect(await sources.conversation(child.id, childMessage)).toBeNull(); expect(await sources.pending(child.id, request)).toEqual([])
  const flush = vi.spyOn(ctx.sessions, 'flush').mockResolvedValue(false)
  onTestFinished(() => { flush.mockRestore() })
  expect(await sources.conversation(parent.id, id)).toBeNull(); expect(await sources.pending(parent.id, request)).toEqual([])
  flush.mockRestore()
  await parentHandle.dispose()
  expect(ctx.sessions.get(parent.id)).toBeUndefined()
  expect((await sources.conversation(parent.id, id))?.text).toBe('原始本人消息')
  expect(await sources.pending(parent.id, request)).toEqual([id])
})
