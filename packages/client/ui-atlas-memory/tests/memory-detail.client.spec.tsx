// @vitest-environment jsdom
/** 详情保留证据与版本操作，修订失败保留用户草稿。 */
import { createRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasMemoryId, AtlasMemorySourceId, MemoryEntry, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { MemoryDetail } from '../src/client/MemoryDetail.tsx'
import { MemoryEditor } from '../src/client/MemoryEditor.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function memory(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: 'memory' as AtlasMemoryId, title: 'Tea preference', text: 'Choose tea', kind: 'fact',
    scope: { kind: 'project', key: '/private/atlas' }, source: { text: 'The user requested green tea', label: 'User request' },
    version: 'v2', revision: 2, status: 'confirmed', enabled: true,
    entities: [], validations: [], reusedSessions: [], history: [], createdAt: 1, updatedAt: 2, ...overrides,
  }
}

function mount(entry: MemoryEntry) {
  const state: MemorySnapshot = {
    revision: 2, entries: [entry], entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} },
  }
  const actions = {
    onEdit: vi.fn(async () => true), onRelate: vi.fn(async () => true), onCancelValidation: vi.fn(async () => {}),
    onEntityCommand: vi.fn(async () => true), onOpenSource: vi.fn(),
  }
  const onEdit = vi.fn()
  render(<MemoryDetail entry={entry} state={state} actions={actions} busy={false} t={makeTranslate(en)}
    scopeLabel="Atlas project" anchorRef={createRef<HTMLElement>()} onEdit={onEdit} onClose={vi.fn()} />)
  return { actions, onEdit }
}

function openMore(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: en.more }))
  fireEvent.click(screen.getByRole('menuitem', { name: label }))
}

describe('Memory reading and evidence', () => {
  it('shows content once with a readable scope and opens the full source in the same detail area', () => {
    const entry = memory({ title: 'Choose tea' })
    mount(entry)
    const detail = screen.getByRole('complementary', { name: en.memoryDetails })
    expect(within(detail).getAllByText(entry.text)).toHaveLength(1)
    expect(detail.textContent).toContain('Atlas project')
    expect(detail.textContent).not.toContain('/private/atlas')
    expect(within(detail).queryByText(entry.source.text)).toBeNull()
    expect(within(detail).queryByRole('textbox')).toBeNull()
    expect(within(detail).queryByRole('heading', { name: en.properties })).toBeNull()

    fireEvent.click(within(detail).getByRole('button', { name: en.viewSource }))
    expect(screen.getAllByRole('complementary')).toHaveLength(1)
    expect(within(detail).getByRole('region', { name: en.viewSource }).textContent).toContain(entry.source.text)
    expect(within(detail).queryByRole('button', { name: en['source.openMessage'] })).toBeNull()
    fireEvent.click(within(detail).getByRole('button', { name: en.back }))
    expect(within(detail).getByText(entry.text)).toBeDefined()
    openMore(en.technicalDetails)
    expect(within(detail).getByText('/private/atlas')).toBeDefined()
  })

  it('previews bounded candidate evidence while keeping the complete source and saved-version confirmation', () => {
    const firstParagraph = 'Evidence '.repeat(80)
    const source = { text: `\n\n${firstParagraph}\n\nLater evidence remains available.`, label: 'Conversation' }
    const entry = memory({ status: 'candidate', source })
    const { actions } = mount(entry)
    const detail = screen.getByRole('complementary', { name: en.memoryDetails })
    expect(detail.querySelector('blockquote')?.textContent).toBe(`${firstParagraph.trim().slice(0, 360)}…`)
    expect(detail.textContent).not.toContain('Later evidence remains available.')
    fireEvent.click(within(detail).getByRole('button', { name: en.confirm }))
    expect(actions.onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v2', action: 'confirm' })
    fireEvent.click(within(detail).getByRole('button', { name: en.viewSource }))
    expect(detail.querySelector('blockquote')?.textContent).toBe(source.text)
  })

  it('restores a selected earlier revision using the current observed version', () => {
    const entry = memory({ history: [{ revision: 1, text: 'Old preference', source: { text: 'Old evidence', label: 'User' }, at: 1 }] })
    const { actions } = mount(entry)
    expect(screen.queryByText('Old evidence')).toBeNull()
    openMore(en.viewHistory)
    expect(screen.getByText('Old evidence')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.rollback }))
    expect(actions.onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v2', action: 'rollback', revision: 1 })
  })

  it('opens each distinct conversation source, including the saved source of an earlier revision', () => {
    const sessionId = 'earlier-session' as SessionId
    const earlier = { sessionId, messageId: 'earlier-message' as MessageId }
    const current = { kind: 'conversation' as const, id: 'source' as AtlasMemorySourceId, version: 'source-v1',
      sessionId, messageId: 'current-message' as MessageId, seq: 7 as SessionSeq }
    const second = { ...current, id: 'second-source' as AtlasMemorySourceId, messageId: 'second-message' as MessageId, seq: 9 as SessionSeq }
    const entry = memory({ source: { text: 'Current excerpt', label: 'Conversation', refs: [current, current, second] },
      history: [{ revision: 1, text: 'Old preference', source: { text: 'Old excerpt', label: 'Conversation', ...earlier }, at: 1 }] })
    const { actions } = mount(entry)
    fireEvent.click(screen.getByRole('button', { name: en.viewSource }))
    expect(screen.getAllByRole('button', { name: /^Open source message/ })).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Open source message 2' }))
    expect(actions.onOpenSource).toHaveBeenLastCalledWith(second)
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    openMore(en.viewHistory)
    fireEvent.click(screen.getByRole('button', { name: en['source.openMessage'] }))
    expect(actions.onOpenSource).toHaveBeenLastCalledWith(earlier)
  })
})

describe('Memory revision editing', () => {
  it('starts from the saved title and scope, keeps evidence read-only and retains a rejected draft', async () => {
    const entry = memory()
    const onEdit = vi.fn(async () => false)
    const onClose = vi.fn()
    const props = { entry, entities: [], kind: entry.kind, busy: false, error: null,
      onCreate: vi.fn(async () => true), onEdit, onClose, t: makeTranslate(en), renderFactorySlot: () => null }
    const { rerender } = render(<MemoryEditor {...props} />)
    fireEvent.click(screen.getByText(en['editor.options'], { selector: 'summary' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.titleField }).value).toBe(entry.title)
    fireEvent.click(screen.getByText(en.viewSource, { selector: 'summary' }))
    expect(screen.getByText(entry.source.text)).toBeDefined()
    expect(screen.queryByRole('textbox', { name: en.source })).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: en.titleField }), { target: { value: 'Corrected title' } })
    fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'Corrected preference' } })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.revise) }))
    await waitFor(() => { expect(onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v2', action: 'revise',
      title: 'Corrected title', text: 'Corrected preference', scope: entry.scope, source: entry.source, entities: [], validFrom: null, validUntil: null }) })
    expect(onClose).not.toHaveBeenCalled()
    rerender(<MemoryEditor {...props} error={en['error.conflict']} />)
    expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.titleField }).value).toBe('Corrected title')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe('Corrected preference')
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(screen.getByRole('dialog', { name: en.discardTitle })).toBeDefined()
  })
})
