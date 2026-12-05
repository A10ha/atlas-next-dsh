// @vitest-environment jsdom
/** 引用选择只列出同范围有效对象，保持既有选择并限制搜索结果数。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasEntityId, MemoryEntity } from '@deepseek-ai/dsh-atlas-memory/types'
import { EntityReferences } from '../src/client/EntityReferences.tsx'
import { entityChoiceLabel } from '../src/client/entity-ui.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const scope = { kind: 'personal' as const }
const entities: MemoryEntity[] = Array.from({ length: 22 }, (_, index) => ({ id: `entity-${index}` as AtlasEntityId,
  name: `Entity ${index}`, aliases: [`Alias ${index}`], scope }))

it('searches beyond the first page and retains selected and merged references for removal', () => {
  const changed = vi.fn()
  const selected = { ...entities[21]!, description: 'Distant object' }
  const merged: MemoryEntity = { ...entities[0]!, id: 'merged' as AtlasEntityId, name: 'Merged', mergedInto: selected.id }
  const hidden: MemoryEntity[] = [
    { ...entities[0]!, id: 'removed' as AtlasEntityId, name: 'Removed', removed: true },
    { ...entities[0]!, id: 'foreign' as AtlasEntityId, name: 'Foreign', scope: { kind: 'project', key: '/other' } },
    { ...merged, id: 'unselected-merged' as AtlasEntityId, name: 'Unselected merged' },
  ]
  function Picker() {
    const [value, setValue] = useState([selected.id, merged.id])
    return <EntityReferences initiallyOpen entities={[...entities.slice(0, 21), selected, merged, ...hidden]} scope={scope}
      value={value} disabled={false} t={t} onChange={(next) => { changed(next); setValue(next) }} />
  }
  render(<Picker />)
  expect(screen.getAllByRole('button', { name: /^Entity \d+ ·/ })).toHaveLength(21)
  expect(screen.getByText(en['entity.moreMatches'])).toBeDefined()
  expect(screen.queryByRole('button', { name: /Foreign|Removed|Unselected merged/ })).toBeNull()
  const search = screen.getByRole('searchbox', { name: en['entity.find'] })
  fireEvent.change(search, { target: { value: 'Alias 20' } })
  expect(screen.queryByRole('button', { name: entityChoiceLabel(entities[0]!, t) })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: entityChoiceLabel(entities[20]!, t) }))
  expect(changed).toHaveBeenLastCalledWith([selected.id, merged.id, entities[20]!.id])
  fireEvent.change(search, { target: { value: 'Distant object' } })
  expect(screen.getByRole('button', { name: entityChoiceLabel(selected, t) })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: entityChoiceLabel(selected, t) }))
  expect(screen.getByRole('region', { name: en.nodeDetails }).textContent).toContain('Distant object')
  expect(changed).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: t('entity.detach', { name: entityChoiceLabel(merged, t) }) }))
  expect(changed).toHaveBeenLastCalledWith([selected.id, entities[20]!.id])
})

it('shows an empty search result and disables additions and unavailable-reference removal while saving', () => {
  const changed = vi.fn()
  const props = { initiallyOpen: true, entities, scope, value: [] as AtlasEntityId[], disabled: false, onChange: changed, t }
  const view = render(<EntityReferences {...props} />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'No matching identity' } })
  expect(screen.getByText(en.noEntityMatches)).toBeDefined()
  view.rerender(<EntityReferences {...props} value={['missing' as AtlasEntityId]} disabled />)
  expect(screen.getByRole('searchbox').hasAttribute('disabled')).toBe(true)
  const unavailable = screen.getByRole('button', { name: t('entity.detach', { name: `${en['entity.referenceUnavailable']} · 1` }) })
  expect(unavailable.hasAttribute('disabled')).toBe(true)
  expect(changed).not.toHaveBeenCalled()
})
