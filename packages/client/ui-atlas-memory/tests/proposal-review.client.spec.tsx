// @vitest-environment jsdom
/** 提案对照、失效状态和未保存修改使用同一审阅区。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { ProposalReview, type ProposalContent } from '../src/client/ProposalReview.tsx'
import type { AtlasEntityId, AtlasMemorySourceId } from '@deepseek-ai/dsh-atlas-memory/types'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const value: ProposalContent = { title: 'Tea preference', text: 'Choose green tea', scope: { kind: 'personal' } }
const previous: ProposalContent = { ...value, text: 'Choose black tea' }
function base() {
  return { value, previous, scopeLabel: 'Personal', evidence: [{ label: 'Tea discussion', quote: 'I now prefer green tea.' }],
    stale: false, busy: false, error: null, draft: null, onDraft: vi.fn(), onAccept: vi.fn(async () => false),
    onIgnore: vi.fn(async () => true), onBlockSource: vi.fn(async () => true), onClose: vi.fn(),
    renderFactorySlot: () => null, t: makeTranslate(en) }
}

it('shows the old value, proposed value and evidence before accepting', () => {
  const props = base()
  render(<ProposalReview {...props} />)
  expect(screen.getByText(previous.text)).toBeDefined()
  expect(screen.getByText(value.text)).toBeDefined()
  expect(screen.getByText('I now prefer green tea.')).toBeDefined()
  expect(screen.getByText('Tea discussion')).toBeDefined()
  expect(props.onAccept).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en['review.accept'] }))
  expect(props.onAccept).toHaveBeenCalledWith(value, undefined, undefined, undefined, undefined)
})

it('prevents accepting stale knowledge while keeping ignore and source blocking available', () => {
  const props = base()
  render(<ProposalReview {...props} stale previous={null} />)
  expect(screen.getByRole('status').textContent).toBe(en['review.stale'])
  expect(screen.getByText(en['review.beforeUnavailable'])).toBeDefined()
  expect(screen.getByRole('button', { name: en['review.accept'] }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: en['review.adjust'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en['review.ignore'] }))
  expect(props.onIgnore).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en['review.blockSource'] }))
  expect(props.onBlockSource).toHaveBeenCalledOnce()
})

it('does not treat missing evidence as an empty but acceptable source', () => {
  render(<ProposalReview {...base()} evidence={[]} previous={undefined} />)
  expect(screen.getByText(en['review.sourceUnavailable'])).toBeDefined()
  expect(screen.getByRole('button', { name: en['review.accept'] }).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByText(en['review.before'])).toBeNull()
})

it('keeps a long excerpt compact and reveals the complete saved quote on request', () => {
  const quote = 'Relevant evidence. '.repeat(80)
  render(<ProposalReview {...base()} evidence={[{ label: 'Original discussion', quote }]} />)
  expect(screen.queryByText(quote)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['review.showQuote'] }))
  expect(screen.getByText(quote.trim())).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['review.hideQuote'] }))
  expect(screen.queryByText(quote)).toBeNull()
})

it('retains rejected adjusted knowledge and protects it when returning', async () => {
  const props = base()
  function Workspace() {
    const [draft, setDraft] = useState<ProposalContent | null>(null)
    return <ProposalReview {...props} draft={draft} onDraft={setDraft} error={en['error.conflict']} />
  }
  render(<Workspace />)
  fireEvent.click(screen.getByRole('button', { name: en['review.adjust'] }))
  fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'Choose jasmine tea' } })
  expect(screen.queryByRole('textbox', { name: en.source })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['review.acceptRevision'] }))
  await waitFor(() => { expect(props.onAccept).toHaveBeenCalledWith({ ...value, text: 'Choose jasmine tea' }, undefined, undefined, undefined, undefined) })
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe('Choose jasmine tea')
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  expect(screen.getByRole('dialog', { name: en.discardTitle })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.keepEditing }))
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe('Choose jasmine tea')
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  fireEvent.click(screen.getByRole('button', { name: en.discard }))
  expect(props.onClose).toHaveBeenCalledOnce()
})

it.each(['revision', 'scope'] as const)('blocks an existing suggested identity after its %s changes', (change) => {
  const props = base()
  render(<ProposalReview {...props} entityReview={{ scope: value.scope, onSelection: vi.fn(),
    suggestions: [{ key: 'project', name: 'Atlas', type: 'project', description: '', aliases: [],
      sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas project' }],
    selections: [{ key: 'project', entityId: 'entity' as AtlasEntityId, ifRevision: 2 }],
    entities: [{ id: 'entity' as AtlasEntityId, name: 'Atlas', aliases: [], type: 'project',
      revision: change === 'revision' ? 3 : 2, scope: change === 'scope' ? { kind: 'project', key: '/other' } : value.scope }],
  }} />)
  expect(screen.getByRole('button', { name: en['review.accept'] }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  expect(props.onAccept).not.toHaveBeenCalled()
})

it('uses revision one for a legacy selection and keeps adjusted knowledge open when the identity becomes unavailable', () => {
  const props = base()
  const entity = { id: 'entity' as AtlasEntityId, name: 'Atlas', aliases: [], type: 'project' as const, scope: value.scope }
  const review = { scope: value.scope, onSelection: vi.fn(),
    suggestions: [{ key: 'project', name: 'Atlas', type: 'project' as const, description: '', aliases: [],
      sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas project' }],
    selections: [{ key: 'project', entityId: entity.id, ifRevision: 1 }], entities: [entity] }
  const view = render(<ProposalReview {...props} draft={value} entityReview={review} />)
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(screen.queryByRole('dialog')).toBeNull()
  view.rerender(<ProposalReview {...props} draft={value} entityReview={{ ...review, entities: [{ ...entity, removed: true }] }} />)
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  expect(screen.getByRole('button', { name: en['review.acceptRevision'] }).hasAttribute('disabled')).toBe(true)
  view.rerender(<ProposalReview {...props} draft={value} busy entityReview={review} />)
  expect(screen.getByRole('button', { name: en.back }).hasAttribute('disabled')).toBe(true)
  expect(props.onClose).not.toHaveBeenCalled()
})
