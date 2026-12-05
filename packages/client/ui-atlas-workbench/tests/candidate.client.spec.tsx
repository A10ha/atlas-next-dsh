// @vitest-environment jsdom
/** 候选保留准确素材版本，未知结果不能盲目重提。 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import { CandidateEditor } from '../src/client/CandidateEditor.tsx'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
it('keeps the original source while editing facts and only reads back an unknown write', async () => {
  const onCandidate = vi.fn<import('@deepseek-ai/dsh-client-ui-atlas-memory/client').MemoryMaterialsOwnerProps['onCandidate']>()
    .mockResolvedValueOnce('unknown').mockResolvedValueOnce('saved')
  render(<CandidateEditor note={{ id: 'material-id' as NoteId, title: 'Title', text: 'Original source', version: 7, updatedAt: 1, color: 'neutral', pinned: false, assets: [] }}
    renderFactorySlot={(_name, input) => <button type="button" onClick={() => {
      (input as FactoryComponentPropsOf<'atlas.memory.scope'>).onChange({ kind: 'personal' })
    }}>Choose scope</button>} onCandidate={onCandidate} onViewCandidates={vi.fn()} onClose={vi.fn()} t={makeTranslate(en)} />)
  expect(screen.getByText(en.properties, { selector: 'summary' }).closest('details')?.open).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Choose scope' }))
  fireEvent.change(screen.getByLabelText(en.factText), { target: { value: 'Edited fact' } })
  fireEvent.click(screen.getByRole('button', { name: en.saveCandidate }))
  await waitFor(() => { expect(screen.getByText(en.candidateUnknown)).toBeDefined() })
  const first = onCandidate.mock.calls[0]
  expect(first?.[0]).toMatchObject({ kind: 'fact', candidate: true, text: 'Edited fact', source: { text: 'Original source' } })
  expect(first?.[0].source.label).toContain('Revision 7')
  expect(screen.getByLabelText(en.factText).closest('fieldset')?.disabled).toBe(true)
  expect(screen.queryByRole('button', { name: en.saveCandidate })).toBeNull()
  fireEvent.submit(screen.getByLabelText(en.factText).closest('form')!)
  expect(onCandidate).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en.checkCandidate }))
  await waitFor(() => { expect(screen.getByText(en.candidateSaved)).toBeDefined() })
  expect(onCandidate.mock.calls[1]).toEqual([first?.[0], true])
})
