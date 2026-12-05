/** 同名身份、范围判断和本地有效期表单保留领域含义。 */
import { expect, it } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasEntityId, MemoryEntity, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { entityChoiceLabel, entityTypeOptions, localDateTime, sameEntityScope } from '../src/client/entity-ui.ts'
import { en } from '../src/client/locales.ts'

it('provides all eight types with distinct labels and distinguishes equal names by their metadata', () => {
  const t = makeTranslate(en)
  const options = entityTypeOptions(t)
  expect(options.map(value => value.value)).toEqual(['person', 'organization', 'project', 'product', 'tool', 'resource', 'concept', 'unclassified'])
  expect(new Set(options.map(value => value.label)).size).toBe(8)
  const entity: MemoryEntity = { id: 'atlas' as AtlasEntityId, name: 'Atlas', aliases: [], scope: { kind: 'personal' } }
  expect(entityChoiceLabel(entity, t)).toBe('Atlas · Unclassified')
  expect(entityChoiceLabel({ ...entity, type: 'project', description: 'Workspace' }, t)).toBe('Atlas · Project · Workspace')
})

it.each<[MemoryScope, MemoryScope, boolean]>([
  [{ kind: 'personal' }, { kind: 'personal' }, true],
  [{ kind: 'personal' }, { kind: 'project', key: '/project' }, false],
  [{ kind: 'project', key: '/project' }, { kind: 'personal' }, false],
  [{ kind: 'project', key: '/project' }, { kind: 'project', key: '/project' }, true],
  [{ kind: 'project', key: '/project' }, { kind: 'project', key: '/other' }, false],
  [{ kind: 'project', key: '/project' }, { kind: 'session', key: '/project' as SessionId }, false],
  [{ kind: 'session', key: 'session' as SessionId }, { kind: 'session', key: 'session' as SessionId }, true],
])('compares explicit scopes without promoting knowledge', (left, right, expected) => {
  expect(sameEntityScope(left, right)).toBe(expected)
})

it('keeps missing time limits empty and formats saved instants in local calendar time', () => {
  expect(localDateTime(null)).toBe(''); expect(localDateTime(undefined)).toBe('')
  expect(localDateTime(new Date(2026, 0, 2, 3, 4, 59).getTime())).toBe('2026-01-02T03:04')
})
