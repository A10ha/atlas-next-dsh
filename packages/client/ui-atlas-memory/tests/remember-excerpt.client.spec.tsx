// @vitest-environment jsdom
/** 原句确认需要明确范围，未知结果只核对既有提交。 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { FactoryComponentPropsOf, GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RememberExcerpt } from '../src/client/RememberExcerpt.tsx'
import type { MemoryMaterialsOwnerProps } from '../src/client/slot-contract.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
it('requires a sentence and explicit scope, then checks an uncertain write without recreating it', async () => {
  const onCandidate = vi.fn<MemoryMaterialsOwnerProps['onCandidate']>().mockResolvedValueOnce('unknown').mockResolvedValueOnce('saved')
  const onClose = vi.fn()
  render(<RememberExcerpt {...({} as GlobalStandardProps)} source={{ text: 'Use blue labels. Draft for later.', label: 'Note · revision 7' }}
    onCandidate={onCandidate} onClose={onClose} t={makeTranslate(en)} useFactorySlot={() => () => null}
    renderFactorySlot={(_name, input) => <button type="button" onClick={() => {
      (input as FactoryComponentPropsOf<'atlas.memory.scope'>).onChange({ kind: 'personal' })
    }}>Choose scope</button>} />)
  const submit = screen.getByRole('button', { name: en['remember.title'] })
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: 'Use blue labels.' }))
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Choose scope' }))
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['remember.title']) }))
  await screen.findByRole('alert')
  const request = onCandidate.mock.calls[0]?.[0]
  expect(request).toMatchObject({ candidate: false, kind: 'fact', text: 'Use blue labels.', scope: { kind: 'personal' },
    source: { text: 'Use blue labels.', label: 'Note · revision 7' } })
  expect(onCandidate.mock.calls[0]?.[1]).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: en['remember.check'] }))
  await waitFor(() => { expect(screen.getByRole('status').textContent).toContain(en.saved) })
  expect(onCandidate.mock.calls[1]).toEqual([request, true])
  expect(onClose).not.toHaveBeenCalled()
})
