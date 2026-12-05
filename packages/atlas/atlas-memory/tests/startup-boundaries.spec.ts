/** 冷启动读取旧持久状态，中断未完成工作并保留空日志的许可范围。 */
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { initialMemoryGovernance } from '../src/governance.ts'
import { memoryDomain } from '../src/schema.ts'
import type { AtlasLearningBatchId, AtlasMemoryId, AtlasValidationId, MemorySnapshot } from '../src/types.ts'
import { boot, freshRoot, unwrap } from './harness.ts'

const empty = (): MemorySnapshot => ({ revision: 0, entries: [], entities: [], relations: [],
  controls: { capture: true, recall: true, sessions: {} } })
async function seed(state: MemorySnapshot): Promise<string> {
  const root = await freshRoot(); const backend = new JsonStorageBackend(join(root, 'storage'))
  try {
    const unit = await backend.kv.open({ name: memoryDomain.name, version: memoryDomain.version, tables: [], hasGlobal: true })
    try { await unit.setGlobal(state) } finally { await unit.close() }
  } finally { await backend.close() }
  return root
}

it('pauses unfinished cold learning batches even when no entry has a running validation', async () => {
  const state = empty(); const governance = initialMemoryGovernance()
  governance.batches = (['waiting', 'running', 'review', 'completed'] as const).map((status, index) => ({
    id: brandString<AtlasLearningBatchId>(`batch-${index}`), status, policyRevision: 0, exclusionRevision: 0,
    scope: { kind: 'personal' }, sources: [], targets: [], at: 1, updatedAt: 1 }))
  state.governance = governance
  const { ctx, provider } = await boot(await seed(state))
  expect(ctx.atlasMemory.catalog().governance.batches.map(batch => batch.status)).toEqual(['paused', 'paused', 'review', 'completed'])
  expect(ctx.atlasMemory.catalog().entries).toEqual([])
  expect(provider.requests).toEqual([])
})

it('interrupts a legacy running validation when the stored snapshot has no governance record', async () => {
  const state = empty()
  state.entries.push({ id: brandString<AtlasMemoryId>('legacy-method'), title: '旧方法', text: '按规则分类', kind: 'method',
    scope: { kind: 'personal' }, source: { text: '原始要求', label: '旧来源' }, revision: 1, version: 'v1', status: 'candidate',
    enabled: true, entities: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 1,
    validations: (['running', 'passed'] as const).map((status, index) => ({ id: brandString<AtlasValidationId>(`validation-${index}`),
      sessionId: SessionId(`check-${index}`), revision: 1, prompt: '检查输入', expected: '{}', status, output: '',
      inputTokens: 0, outputTokens: 0, at: 1 })) })
  const { ctx, provider } = await boot(await seed(state))
  expect(ctx.atlasMemory.catalog().entries[0]?.validations.map(validation => validation.status)).toEqual(['interrupted', 'passed'])
  expect(ctx.atlasMemory.catalog().governance.batches).toEqual([])
  expect(provider.requests).toEqual([])
})

it('does not invent a captured prefix when restoring capture for a durable header-only cold session', async () => {
  const root = await freshRoot(); const { ctx, provider } = await boot(root)
  const id = SessionId('empty-durable-session')
  const handle = await ctx.sessionPersistence.create({ id, version: SESSION_FORMAT_VERSION, createdAt: 1, cwd: root, isSeeded: false })
  try { await handle.flush() } finally { await handle.close() }
  expect(ctx.sessions.get(id)).toBeUndefined()
  const reader = await ctx.sessionPersistence.open(id, 'read')
  try { expect((await reader.read()).events).toEqual([]) } finally { await reader.close() }
  let state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: false } }))
  state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: true } }))
  expect(ctx.atlasMemory.catalog().controls.capture).toBe(true)
  expect(ctx.atlasMemory.catalog().governance.conversationExclusions?.some(range => range.sessionId === id) ?? false).toBe(false)
  expect(provider.requests).toEqual([])
})
