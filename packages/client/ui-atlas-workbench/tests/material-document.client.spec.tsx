// @vitest-environment jsdom
/** 原生图片在编辑器中显示临时地址，正文仍保留持久引用。 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { MaterialDocument } from '../src/client/MaterialDocument.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
function pasteImage(editor: HTMLElement): void {
  fireEvent.paste(editor, { clipboardData: {
    files: [new File(['x'], 'image.png', { type: 'image/png' })], getData: () => '',
  } })
}
it('displays a native image without replacing its durable Markdown reference', async () => {
  const reference = 'atlas-image:sha256:fixture'
  const preview = 'data:image/png;base64,aW1hZ2U='
  const useResource = (() => ({ status: 'live', value: { sources: { [reference]: preview }, failed: [] }, failure: undefined })) as GlobalStandardProps['useResource']
  const change = vi.fn()
  render(<MaterialDocument note={null} value={`## Image\n\n![Evidence](${reference})`} label="Content"
    onChange={change} useResource={useResource} t={makeTranslate(en)} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  expect(editor.querySelector('img[src]')?.getAttribute('src')).toBe(preview)
  await act(async () => {
    const paragraph = document.createElement('p'); paragraph.textContent = 'A retained edit'
    editor.append(paragraph)
    fireEvent.input(editor, { inputType: 'insertText', data: 'A retained edit' })
  })
  await waitFor(() => { expect(change).toHaveBeenCalled() })
  expect(change.mock.lastCall?.[0]).toContain(reference)
  expect(change.mock.lastCall?.[0]).not.toContain('data:image')
})

it('pastes an image at the cursor and publishes only its durable reference after upload', async () => {
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  // jsdom 缺少 Range 几何，撤销后的自动滚动仍需要可读矩形。
  const rectangles = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(0, 0, 1, 1)] })
  onTestFinished(() => {
    if (rectangles) Object.defineProperty(Range.prototype, 'getClientRects', rectangles)
    else Reflect.deleteProperty(Range.prototype, 'getClientRects')
  })
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static override createObjectURL = vi.fn(() => 'blob:note-preview')
    static override revokeObjectURL = vi.fn()
  })
  const pending = Promise.withResolvers<ImageAttachmentRef>()
  const upload = vi.fn(() => pending.promise), change = vi.fn(), busy = vi.fn()
  const file = new File(['image'], 'pasted.png', { type: 'image/png' })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  render(<MaterialDocument note={null} value="A note" label="Content" onChange={change}
    uploadImage={upload} onImageBusy={busy} useResource={() => ({ status: 'none', value: undefined, failure: undefined })} t={makeTranslate(en)} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  fireEvent.paste(editor, { clipboardData: { files: [file], getData: () => '' } })
  await waitFor(() => { expect(upload).toHaveBeenCalledWith(file, expect.any(AbortSignal)) })
  expect(editor.querySelector('img[src]')?.getAttribute('src')).toBe('blob:note-preview')
  expect(change.mock.calls.flat().join('')).not.toContain('blob:')
  expect(busy).toHaveBeenLastCalledWith(true)
  clock.mockReturnValue(2000)
  await act(async () => { pending.resolve({ attachmentId: 'sha256:pasted' as never, mediaType: 'image/png', bytes: 5, width: 1, height: 1 }) })
  await waitFor(() => { expect(change).toHaveBeenLastCalledWith(expect.stringContaining('atlas-image:sha256:pasted')) })
  expect(change.mock.lastCall?.[0]).toContain('A note')
  expect(change.mock.lastCall?.[0]).not.toContain('blob:')
  expect(busy).toHaveBeenLastCalledWith(false)
  fireEvent.click(screen.getByRole('button', { name: en['format.undo'] }))
  expect(change.mock.lastCall?.[0]).not.toContain('atlas-image:sha256:pasted')
  expect(change.mock.lastCall?.[0]).not.toContain('blob:')
  fireEvent.click(screen.getByRole('button', { name: en['format.redo'] }))
  expect(change.mock.lastCall?.[0]).toContain('atlas-image:sha256:pasted')
  expect(change.mock.calls.flat().join('')).not.toContain('blob:')
})

it.each(['failed', 'cancelled'] as const)('retains edits and removes an unsaved preview when upload is %s', async (outcome) => {
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static override createObjectURL = vi.fn(() => 'blob:pending-image')
    static override revokeObjectURL = vi.fn()
  })
  const pending = Promise.withResolvers<ImageAttachmentRef>()
  const upload = vi.fn((_file: File, _signal: AbortSignal) => pending.promise), change = vi.fn()
  render(<MaterialDocument note={null} value="Retained text" label="Content" onChange={change} uploadImage={upload}
    useResource={() => ({ status: 'none', value: undefined, failure: undefined })} t={makeTranslate(en)} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  fireEvent.paste(editor, { clipboardData: { files: [new File(['x'], 'picture.png', { type: 'image/png' })], getData: () => '' } })
  await waitFor(() => { expect(upload).toHaveBeenCalled() })
  if (outcome === 'cancelled') {
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect(upload.mock.calls[0]?.[1].aborted).toBe(true)
  }
  await act(async () => {
    if (outcome === 'failed') pending.reject(new Error('Storage unavailable'))
    else pending.resolve({ attachmentId: 'late' as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 })
  })
  await waitFor(() => { expect(change).toHaveBeenLastCalledWith('Retained text') })
  expect(editor.querySelector('img[src]')).toBeNull()
  expect(change.mock.calls.flat().join('')).not.toMatch(/blob:|atlas-image:late/u)
  if (outcome === 'failed') expect(screen.getByRole('alert').textContent).toBe(en.imageUploadFailed)
  else expect(screen.queryByRole('alert')).toBeNull()
})

it('loads a saved image when its resource arrives without replacing the editing surface', async () => {
  const reference = 'atlas-image:later'
  const useResource: GlobalStandardProps['useResource'] = () => ({ status: 'none', value: undefined, failure: undefined })
  const props = { note: null, value: `![Saved](${reference})`, label: 'Content', onChange: vi.fn(), t: makeTranslate(en) }
  const result = render(<MaterialDocument {...props} useResource={useResource} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  const ready = (() => ({ status: 'live', value: { sources: { [reference]: 'data:image/png;base64,aW1hZ2U=' }, failed: [] }, failure: undefined })) as GlobalStandardProps['useResource']
  result.rerender(<MaterialDocument {...props} useResource={ready} />)
  await waitFor(() => { expect(editor.querySelector('img[src]')?.getAttribute('src')).toBe('data:image/png;base64,aW1hZ2U=') })
  expect(screen.getByRole('textbox', { name: 'Content' })).toBe(editor)
  expect(props.onChange.mock.calls.flat().join('')).not.toContain('data:image')
})

it.each(['pending', 'keyboard', 'finished'] as const)('undoes a %s image paste without undoing the preceding text edit', async (phase) => {
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  const rectangles = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(0, 0, 1, 1)] })
  onTestFinished(() => {
    if (rectangles) Object.defineProperty(Range.prototype, 'getClientRects', rectangles)
    else Reflect.deleteProperty(Range.prototype, 'getClientRects')
  })
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static override createObjectURL = vi.fn(() => 'blob:fast-image')
    static override revokeObjectURL = vi.fn()
  })
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const pending = Promise.withResolvers<ImageAttachmentRef>()
  const change = vi.fn<(value: string) => void>()
  render(<MaterialDocument note={null} value="A note" label="Content" onChange={change}
    uploadImage={() => pending.promise} useResource={() => ({ status: 'none', value: undefined, failure: undefined })} t={makeTranslate(en)} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  fireEvent.paste(editor, { clipboardData: { files: [], types: ['text/plain'], getData: (type: string) => type === 'text/plain' ? 'A new edit ' : '' } })
  await waitFor(() => { expect(change.mock.lastCall?.[0]).toContain('A new edit') })
  const text = change.mock.lastCall?.[0]
  fireEvent.paste(editor, { clipboardData: { files: [new File(['x'], 'fast.png', { type: 'image/png' })], getData: () => '' } })
  if (phase !== 'finished') {
    if (phase === 'keyboard') fireEvent.keyDown(editor, { key: 'z', ctrlKey: true })
    else fireEvent.click(screen.getByRole('button', { name: en['format.undo'] }))
    expect(change.mock.lastCall?.[0]).toBe(text)
    expect(editor.querySelector('img[src]')).toBeNull()
  }
  await act(async () => { pending.resolve({ attachmentId: 'sha256:fast' as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 }) })
  if (phase === 'finished') {
    await waitFor(() => { expect(change.mock.lastCall?.[0]).toContain('atlas-image:sha256:fast') })
    fireEvent.click(screen.getByRole('button', { name: en['format.undo'] }))
    expect(change.mock.lastCall?.[0]).toBe(text)
  } else {
    await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })
    expect(change.mock.lastCall?.[0]).toBe(text)
    expect(editor.querySelector('img[src]')).toBeNull()
  }
})

it('accepts another image after cancelling one whose native write is still settling', async () => {
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static override createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValue('blob:second')
    static override revokeObjectURL = vi.fn()
  })
  const first = Promise.withResolvers<ImageAttachmentRef>(), second = Promise.withResolvers<ImageAttachmentRef>()
  const upload = vi.fn<(file: File, signal: AbortSignal) => Promise<ImageAttachmentRef>>()
    .mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
  const change = vi.fn<(value: string) => void>()
  render(<MaterialDocument note={null} value="Retained" label="Content" onChange={change} uploadImage={upload}
    useResource={() => ({ status: 'none', value: undefined, failure: undefined })} t={makeTranslate(en)} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  pasteImage(editor)
  await waitFor(() => { expect(upload).toHaveBeenCalledTimes(1) })
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(editor.querySelector('img[src]')).toBeNull()
  pasteImage(editor)
  await waitFor(() => { expect(upload).toHaveBeenCalledTimes(2) })
  expect(upload.mock.calls[1]?.[1].aborted).toBe(false)
  await act(async () => { second.resolve({ attachmentId: 'second' as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 }) })
  await act(async () => { first.resolve({ attachmentId: 'first' as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 }) })
  await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })
  expect(change.mock.lastCall?.[0]).toContain('atlas-image:second')
  expect(change.mock.lastCall?.[0]).not.toContain('atlas-image:first')
  expect(change.mock.lastCall?.[0]).toContain('Retained')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('undoes only the latest paste while an earlier image is still uploading', async () => {
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static override createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValue('blob:second')
    static override revokeObjectURL = vi.fn()
  })
  const first = Promise.withResolvers<ImageAttachmentRef>(), second = Promise.withResolvers<ImageAttachmentRef>()
  const upload = vi.fn<(file: File, signal: AbortSignal) => Promise<ImageAttachmentRef>>()
    .mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
  const change = vi.fn<(value: string) => void>()
  render(<MaterialDocument note={null} value="Retained" label="Content" onChange={change} uploadImage={upload}
    useResource={() => ({ status: 'none', value: undefined, failure: undefined })} t={makeTranslate(en)} />)
  const editor = screen.getByRole('textbox', { name: 'Content' })
  pasteImage(editor); pasteImage(editor)
  await waitFor(() => { expect(upload).toHaveBeenCalledTimes(2) })
  fireEvent.click(screen.getByRole('button', { name: en['format.undo'] }))
  expect(upload.mock.calls[0]?.[1].aborted).toBe(false)
  expect(upload.mock.calls[1]?.[1].aborted).toBe(true)
  await act(async () => { first.resolve({ attachmentId: 'first' as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 }) })
  await act(async () => { second.resolve({ attachmentId: 'second' as never, mediaType: 'image/png', bytes: 1, width: 1, height: 1 }) })
  await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })
  expect(change.mock.lastCall?.[0]).toContain('atlas-image:first')
  expect(change.mock.lastCall?.[0]).not.toContain('atlas-image:second')
  expect(change.mock.lastCall?.[0]).toContain('Retained')
})
