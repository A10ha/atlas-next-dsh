// @vitest-environment jsdom
/** 非模态便签保留正文，保存时仍可操作正文与页面。 */
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, act, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { createCaptureStore } from '../src/client/capture-store.ts'
import { CaptureOverlay } from '../src/client/Capture.tsx'
import { en } from '../src/client/locales.ts'
import { editRichText } from './rich-text.ts'

afterEach(cleanup)
it('allows the task behind it to remain interactive and keeps text across close and minimize', async () => {
  const instance = createCaptureStore().create()
  instance.actions.preferences(true, true, true)
  const saveCapture = vi.fn(async () => { instance.actions.progress('saved', false) })
  const discardCapture = vi.fn(() => { instance.actions.replace('') })
  const outside = vi.fn()
  const useStore = <T,>(selector: (value: ReturnType<typeof instance.getSnapshot>) => T): T =>
    useSyncExternalStore(listener => instance.subscribe(listener), () => selector(instance.getSnapshot()))
  render(<><button onClick={outside}>Continue task</button><CaptureOverlay {...({} as GlobalStandardProps)}
    actions={instance.actions} useStore={useStore} newCapture={vi.fn()} saveCopy={vi.fn()}
    useSaved={vi.fn()} discardCapture={discardCapture}
    useCatalog={select => select({ state: 'ready', catalog: { notes: [], flows: [], runs: [] } })}
    useResource={() => ({ status: 'none', value: undefined, failure: undefined })}
    uploadCaptureImage={vi.fn()} prepareMemory={vi.fn(async () => null)}
    renderFactorySlot={() => null} saveCapture={saveCapture} t={makeTranslate(en)} /></>)
  act(() => { instance.actions.open() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.querySelector('[aria-modal]')).toBeNull()
  await editRichText(screen.getByLabelText(en.text), 'Quick thought')
  fireEvent.click(screen.getByRole('button', { name: 'Continue task' }))
  expect(outside).toHaveBeenCalledOnce()
  act(() => { instance.actions.progress('saving', true) })
  await editRichText(screen.getByLabelText(en.text), 'Quick thought keeps growing')
  expect(instance.getSnapshot().text).toBe('Quick thought keeps growing')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.captureMinimize })) })
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.captureRestore }))
  expect(screen.getByLabelText(en.text).textContent).toBe('Quick thought keeps growing')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.close })) })
  expect(screen.queryByRole('region', { name: en.quickCapture })).toBeNull()
  act(() => { instance.actions.open() })
  const textarea = screen.getByLabelText(en.text)
  expect(textarea.textContent).toBe('Quick thought keeps growing')
  saveCapture.mockClear()
  fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true, isComposing: true })
  expect(saveCapture).not.toHaveBeenCalled()
  await act(async () => { fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true }) })
  expect(saveCapture).toHaveBeenCalledOnce()
  expect(screen.getByRole('region', { name: en.quickCapture })).toBeTruthy()
  expect(instance.getSnapshot().text).toBe('Quick thought keeps growing')
  act(() => { instance.actions.progress('source-missing', false) })
  fireEvent.click(screen.getByRole('button', { name: en.discard }))
  expect(discardCapture).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.keepEditing }))
  expect(instance.getSnapshot().text).toBe('Quick thought keeps growing')
  fireEvent.click(screen.getByRole('button', { name: en.discard }))
  fireEvent.click(within(screen.getByRole('dialog', { name: en.discardTitle })).getByRole('button', { name: en.discard }))
  expect(discardCapture).toHaveBeenCalledOnce()
  expect(instance.getSnapshot().text).toBe('')
})
