/** 提案协议不允许模型提升范围、制造身份或跳过引用。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { AtlasLearningBatchId, AtlasMemorySourceId, MemoryFrozenBatch } from '@deepseek-ai/dsh-atlas-memory/types'
import { parseProposals, proposalInstructions, renderLearningInput } from '../src/proposals.ts'

const batch = brandString<AtlasLearningBatchId>('frozen-batch')
const value = { change: 'create', kind: 'fact', title: '周报时间', text: '项目周报在周四提交。',
  citations: [{ sourceId: 'actual-source', quote: '这个项目周报改到周四' }], reason: '供下次编写周报使用。' }

it('binds stable proposal identity and the exact Host scope while allowing no-save output', () => {
  const text = JSON.stringify({ proposals: [value] })
  const first = parseProposals(text, batch, { kind: 'project', key: '/project-a' }, 4)
  expect(first).toEqual(parseProposals(text, batch, { kind: 'project', key: '/project-a' }, 4))
  expect(first.proposals[0]?.scope).toEqual({ kind: 'project', key: '/project-a' })
  expect(parseProposals('{"proposals":[]}', batch, { kind: 'personal' }, 4)).toEqual({ proposals: [], received: 0 })
})

it('rejects missing evidence, invented scope fields and incomplete correction targets', () => {
  const { change: _change, ...withoutChange } = value
  for (const invalid of [{ ...value, citations: [] }, { ...value, scope: { kind: 'personal' } },
    { ...value, change: 'revise' }, { ...value, targetId: 'old-record' },
    { ...withoutChange, targetId: 'old-record', ifVersion: 'old-version' }]) {
    expect(() => parseProposals(JSON.stringify({ proposals: [invalid] }), batch, { kind: 'personal' }, 4)).toThrow()
  }
  expect(() => parseProposals(JSON.stringify({ proposals: [value, value] }), batch, { kind: 'personal' }, 1)).toThrow()
})

it('offers target operations only when the frozen batch contains related records', () => {
  expect(proposalInstructions(false)).toContain('Omit change for a new record.')
  expect(proposalInstructions(false)).not.toContain('use change=revise or change=support')
  expect(proposalInstructions(true)).toContain('exactly as listed in related records')
})

it('assigns sourced entity suggestion keys without accepting model identity decisions', () => {
  const suggestion = { name: '陈敏', type: 'person', aliases: ['小陈'], description: '星河项目负责人',
    sourceId: 'actual-source', quote: '星河项目负责人陈敏，也叫小陈' }
  const output = JSON.stringify({ proposals: [{ ...value, entitySuggestions: [suggestion] }] })
  const first = parseProposals(output, batch, { kind: 'personal' }, 4)
  expect(first.proposals[0]?.entitySuggestions?.[0]).toMatchObject(suggestion)
  expect(first.proposals[0]?.entitySuggestions?.[0]?.key).toMatch(/^[a-f0-9]{64}$/u)
  expect(parseProposals(output, batch, { kind: 'personal' }, 4)).toEqual(first)
  for (const extra of [{ entityId: 'model-chosen' }, { key: 'model-key' }, { mergeInto: 'another-person' }]) {
    expect(() => parseProposals(JSON.stringify({ proposals: [{ ...value,
      entitySuggestions: [{ ...suggestion, ...extra }] }] }), batch, { kind: 'personal' }, 4)).toThrow()
  }
})

it('keeps supported procedure proposals in the same owner-review protocol', () => {
  const result = parseProposals(JSON.stringify({ proposals: [{ ...value, kind: 'method' }] }), batch, { kind: 'personal' }, 4)
  expect(result.proposals[0]?.kind).toBe('method')
  expect(result.proposals[0]?.citations).toEqual(value.citations)
})

it('keeps the cited fact when an optional entity is unsupported and restores the full source identity', () => {
  const ref = { kind: 'conversation' as const, id: brandString<AtlasMemorySourceId>('real-source-id'),
    sessionId: SessionId('real-session'), messageId: brandString<MessageId>('real-message'), version: 'original-version',
    seq: 1 as SessionSeq }
  const scope = { kind: 'project' as const, key: '/frozen-project' }
  const quote = '潮生项目的验收点一直设在蓝室。'
  const frozen: MemoryFrozenBatch = { batch: { id: batch, scope, policyRevision: 0, exclusionRevision: 0,
    sources: [ref], targets: [], status: 'running', at: 1, updatedAt: 1 },
  related: [], sources: [{ ref, scope, title: '验收点', at: 1, text: quote }] }
  const { input, sources } = renderLearningInput(frozen, 'Classification rules.')
  const evidence = { sourceId: '1', span: 0 }
  const output = JSON.stringify({ proposals: [{ kind: 'fact', title: 'Reception in the White Room',
    body: 'The reception is in the White Room.', citations: [evidence],
    entitySuggestions: [{ name: 'White Room', type: 'resource', aliases: [], description: 'Room', ...evidence }] }] })
  expect(input).not.toContain('real-source-id')
  expect(parseProposals(output, batch, scope, 4, sources).proposals).toMatchObject([
    { text: quote, citations: [{ sourceId: ref.id, quote }], entitySuggestions: [] },
  ])
})
