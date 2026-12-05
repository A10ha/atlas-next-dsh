/** 默认关联只复用唯一、同范围、同类型、确切同名的实体。 @module */
import { expect, it } from 'vitest'
import type { AtlasEntityId, AtlasMemorySourceId, MemoryEntity, MemoryEntitySuggestion } from '../src/types.ts'
import { suggestedEntitySelections } from '../src/entity-selection.ts'

const suggestion: MemoryEntitySuggestion = { key: 'atlas', name: 'Atlas', type: 'project', aliases: [], description: '',
  sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas project' }
const entity: MemoryEntity = { id: 'atlas' as AtlasEntityId, name: 'Atlas', type: 'project', aliases: [],
  scope: { kind: 'personal' }, revision: 3 }

it('creates missing entities and reuses one exact match with its observed revision', () => {
  expect(suggestedEntitySelections([suggestion], [], entity.scope)).toEqual([{ key: 'atlas' }])
  expect(suggestedEntitySelections([suggestion], [entity], entity.scope)).toEqual([{ key: 'atlas', entityId: entity.id, ifRevision: 3 }])
})

it('keeps ambiguous names, aliases, other types, other scopes and removed identities separate', () => {
  for (const entities of [[entity, { ...entity, id: 'other' as AtlasEntityId }], [{ ...entity, name: 'Atlas Next', aliases: ['Atlas'] }],
    [{ ...entity, type: 'product' as const }], [{ ...entity, removed: true }],
    [{ ...entity, scope: { kind: 'project' as const, key: '/project' } }]]) {
    expect(suggestedEntitySelections([suggestion], entities, entity.scope)).toEqual([{ key: 'atlas' }])
  }
})
