// @vitest-environment jsdom
/** 就地修订比较打开时的版本，保存失败或外部更新时保留正文草稿。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasMemoryId, MemoryEntry } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryCorrection, type MemoryCorrectionDraft } from '../src/client/MemoryCorrection.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const entry: MemoryEntry = { id: 'memory' as AtlasMemoryId, kind: 'fact', title: 'Dock', text: 'Use the north dock',
  source: { text: 'The dock is north', label: 'Owner' }, scope: { kind: 'project', key: '/project' },
  revision: 1, version: 'observed', status: 'confirmed', enabled: true, entities: [], history: [], validations: [], reusedSessions: [],
  validFrom: 1, validUntil: 9000000000000, createdAt: 1, updatedAt: 1 }
function mount(accept = true) {
  const onEdit = vi.fn(async () => accept)
  const onClose = vi.fn()
  function Editor({ version }: { version: string }) {
    const [draft, setDraft] = useState<MemoryCorrectionDraft>({ entry, text: entry.text })
    const [discarding, setDiscarding] = useState(false)
    return <MemoryCorrection draft={draft} onChange={setDraft} discarding={discarding} onDiscarding={setDiscarding}
      currentVersion={version} busy={false} onEdit={onEdit} onClose={onClose} t={makeTranslate(en)} />
  }
  const view = render(<Editor version="observed" />)
  return { onEdit, onClose, update: () => { view.rerender(<Editor version="changed-elsewhere" />) } }
}
it('saves the observed revision with its original evidence and entity references', async () => {
  const ui = mount()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Use the south dock' } })
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(ui.onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'observed', action: 'revise',
    text: 'Use the south dock', source: entry.source, entities: [] }) })
  expect(ui.onClose).toHaveBeenCalledOnce()
})
it('keeps rejected edits and blocks a changed version without replacing the draft', async () => {
  const ui = mount(false)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My correction' } })
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await screen.findByRole('alert')
  expect(ui.onClose).not.toHaveBeenCalled()
  ui.update()
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('My correction')
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.revise }).disabled).toBe(true)
  expect(ui.onEdit).toHaveBeenCalledOnce()
})
it('requires a decision before discarding edited text in the same panel', () => {
  const ui = mount()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Unsaved' } })
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(screen.getByRole('group', { name: en.discardTitle })).toBeDefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.keepEditing }))
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Unsaved')
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  fireEvent.click(screen.getByRole('button', { name: en.discard }))
  expect(ui.onClose).toHaveBeenCalledOnce()
})
