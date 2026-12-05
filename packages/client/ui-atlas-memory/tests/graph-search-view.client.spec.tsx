// @vitest-environment jsdom
/** 搜索建议保留输入焦点，并按可见结果处理键盘、输入法和关闭。 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasEntityId } from '@deepseek-ai/dsh-atlas-memory/types'
import { GraphSearch } from '../src/client/GraphSearch.tsx'
import type { GraphMatch } from '../src/client/graph-search.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const results: GraphMatch[] = Array.from({ length: 9 }, (_, index) => ({ kind: 'entity', type: 'project', id: `entity-${index}` as AtlasEntityId, label: `Entity ${index}` }))
const callbacks = () => ({ onChange: vi.fn(), onSelect: vi.fn() })

it('wraps keyboard selection, keeps composing text and closes on Escape or blur', () => {
  const actions = callbacks()
  render(<GraphSearch value="entity" results={results} suggestions t={t} {...actions} />)
  const search = screen.getByRole('combobox', { name: en.searchEntities })
  fireEvent.focus(search)
  expect(screen.getAllByRole('option')).toHaveLength(8)
  expect(screen.getByRole('option', { name: `Entity 0 ${en['entity.type.project']}` })).toBeDefined()
  expect(screen.getByText(en.searchMore)).toBeDefined()
  fireEvent.keyDown(search, { key: 'ArrowUp' })
  expect(search.getAttribute('aria-activedescendant')).toMatch(/-7$/)
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(search.getAttribute('aria-activedescendant')).toMatch(/-0$/)
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(actions.onSelect).not.toHaveBeenCalled()
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(actions.onSelect).toHaveBeenCalledWith(results[0])
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.keyDown(search, { key: 'ArrowUp' })
  expect(search.getAttribute('aria-activedescendant')).toMatch(/-0$/)
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.focus(search)
  fireEvent.blur(search)
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.change(search, { target: { value: 'updated' } })
  expect(actions.onChange).toHaveBeenCalledWith('updated')
})

it('selects a relation by pointer and tolerates empty or refreshed results', () => {
  const actions = callbacks()
  const relation: GraphMatch = { kind: 'relation', key: 'relation', from: 'atlas' as AtlasEntityId,
    to: 'dsh' as AtlasEntityId, label: 'Atlas depends on DSH' }
  const props = { value: 'Atlas', results: [relation], suggestions: true, t, ...actions }
  const view = render(<GraphSearch {...props} />)
  const search = screen.getByRole('combobox', { name: en.searchEntities })
  fireEvent.focus(search)
  const option = screen.getByRole('option')
  expect(fireEvent.pointerDown(option)).toBe(false)
  fireEvent.click(option)
  expect(actions.onSelect).toHaveBeenCalledWith(relation)
  view.rerender(<GraphSearch {...props} results={[]} />)
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(screen.getByText(en.noEntityMatches)).toBeDefined()
  fireEvent.keyDown(search, { key: 'ArrowUp' })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(actions.onSelect).toHaveBeenCalledOnce()
  view.rerender(<GraphSearch {...props} results={results} />)
  fireEvent.keyDown(search, { key: 'ArrowUp' })
  view.rerender(<GraphSearch {...props} />)
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(actions.onSelect).toHaveBeenCalledOnce()
  view.rerender(<GraphSearch {...props} value=" " />)
  expect(screen.queryByRole('listbox')).toBeNull()
  view.rerender(<GraphSearch {...props} suggestions={false} />)
  expect(screen.getByRole('searchbox', { name: en.searchEntities }).hasAttribute('aria-autocomplete')).toBe(false)
})
