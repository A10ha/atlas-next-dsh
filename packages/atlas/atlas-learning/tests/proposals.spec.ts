/** 提案协议不允许模型提升范围、制造身份或跳过引用。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'
import { parseProposals } from '../src/proposals.ts'

const batch = brandString<AtlasLearningBatchId>('frozen-batch')
const value = { change: 'create', kind: 'fact', title: '周报时间', text: '项目周报在周四提交。',
  citations: [{ sourceId: 'actual-source', quote: '这个项目周报改到周四' }], reason: '供下次编写周报使用。' }

it('binds stable proposal identity and the exact Host scope while allowing no-save output', () => {
  const text = JSON.stringify({ proposals: [value] })
  const first = parseProposals(text, batch, { kind: 'project', key: '/project-a' }, 4)
  expect(first).toEqual(parseProposals(text, batch, { kind: 'project', key: '/project-a' }, 4))
  expect(first[0]?.scope).toEqual({ kind: 'project', key: '/project-a' })
  expect(parseProposals('{"proposals":[]}', batch, { kind: 'personal' }, 4)).toEqual([])
})

it('rejects missing evidence, invented scope fields and incomplete correction targets', () => {
  for (const invalid of [{ ...value, citations: [] }, { ...value, scope: { kind: 'personal' } },
    { ...value, change: 'revise' }, { ...value, targetId: 'old-record' }]) {
    expect(() => parseProposals(JSON.stringify({ proposals: [invalid] }), batch, { kind: 'personal' }, 4)).toThrow()
  }
  expect(() => parseProposals(JSON.stringify({ proposals: [value, value] }), batch, { kind: 'personal' }, 1)).toThrow()
})

it('assigns sourced entity suggestion keys without accepting model identity decisions', () => {
  const suggestion = { name: '陈敏', type: 'person', aliases: ['小陈'], description: '星河项目负责人',
    sourceId: 'actual-source', quote: '星河项目负责人陈敏，也叫小陈' }
  const output = JSON.stringify({ proposals: [{ ...value, entitySuggestions: [suggestion] }] })
  const first = parseProposals(output, batch, { kind: 'personal' }, 4)
  expect(first[0]?.entitySuggestions?.[0]).toMatchObject(suggestion)
  expect(first[0]?.entitySuggestions?.[0]?.key).toMatch(/^[a-f0-9]{64}$/u)
  expect(parseProposals(output, batch, { kind: 'personal' }, 4)).toEqual(first)
  for (const extra of [{ entityId: 'model-chosen' }, { key: 'model-key' }, { mergeInto: 'another-person' }]) {
    expect(() => parseProposals(JSON.stringify({ proposals: [{ ...value,
      entitySuggestions: [{ ...suggestion, ...extra }] }] }), batch, { kind: 'personal' }, 4)).toThrow()
  }
})

it('keeps supported procedure proposals in the same owner-review protocol', () => {
  const result = parseProposals(JSON.stringify({ proposals: [{ ...value, kind: 'method' }] }), batch, { kind: 'personal' }, 4)
  expect(result[0]?.kind).toBe('method')
  expect(result[0]?.citations).toEqual(value.citations)
})
