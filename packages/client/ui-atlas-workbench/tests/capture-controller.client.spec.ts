// @vitest-environment jsdom
/** 便签写入竞态与未知结果核对，使用明确的远程完成屏障。 */
import { afterEach, expect, it, vi } from 'vitest'
import type { AtlasNote, NoteId, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import { CaptureController } from '../src/client/capture-controller.ts'
import { createCaptureStore } from '../src/client/capture-store.ts'
import { captureGeometry } from '../src/client/capture-geometry.ts'

const id = 'note-1' as NoteId
const controllers: CaptureController[] = []
afterEach(async () => { await Promise.all(controllers.splice(0).map(controller => controller.dispose())); vi.useRealTimers() })
function row(request: NoteWrite): AtlasNote {
  return { ...request, id: request.id ?? id, version: (request.ifVersion ?? 0) + 1, updatedAt: 1 }
}
function setup(write: (request: NoteWrite) => Promise<AtlasNote>, read: () => Promise<AtlasNote | undefined>) {
  const view = createCaptureStore().create()
  view.actions.preferences(true, true, true)
  const controller = new CaptureController(view, { write, read, id: () => id, delay: () => 600 })
  controllers.push(controller)
  view.actions.open()
  return { view, controller }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
it('autosaves without closing or clearing the note', async () => {
  vi.useFakeTimers()
  const write = vi.fn(async (request: NoteWrite) => row(request))
  const { view } = setup(write, async () => undefined)
  view.actions.edit('first thought')
  await vi.advanceTimersByTimeAsync(600)
  expect(write).toHaveBeenCalledTimes(1)
  expect(view.getSnapshot()).toMatchObject({ text: 'first thought', open: true, busy: false, status: 'saved' })
})
it('retains the current draft and blocks external switches until its image upload settles', async () => {
  vi.useFakeTimers()
  const write = vi.fn(async (request: NoteWrite) => row(request))
  const { view, controller } = setup(write, async () => undefined)
  view.actions.edit('saved text')
  await controller.save()
  const generation = view.getSnapshot().generation
  view.actions.images(true)
  view.actions.edit('saved text plus typing during upload')
  expect(controller.isSaved()).toBe(false)
  expect(await controller.newNote()).toBe(false)
  expect(await controller.openNote({ ...row({ ifVersion: null, title: '', text: 'another note', color: 'neutral', pinned: false, assets: [] }), id: 'another' as NoteId })).toBe(false)
  expect(view.getSnapshot()).toMatchObject({ generation, text: 'saved text plus typing during upload' })
  view.actions.images(false)
  await vi.advanceTimersByTimeAsync(600)
  expect(write.mock.lastCall?.[0].text).toBe('saved text plus typing during upload')
  expect(controller.isSaved()).toBe(true)
})
it('rechecks an upload that starts while a new-note action awaits the current write', async () => {
  const pending = deferred<AtlasNote>()
  const write = vi.fn((_request: NoteWrite) => pending.promise)
  const { view, controller } = setup(write, async () => undefined)
  view.actions.edit('retained')
  const switching = controller.newNote()
  view.actions.images(true)
  pending.resolve(row(write.mock.calls[0]![0]))
  expect(await switching).toBe(false)
  expect(view.getSnapshot()).toMatchObject({ text: 'retained', generation: 0, uploading: true })
  view.actions.images(false)
  expect(await controller.newNote()).toBe(true)
})
it('keeps input editable during a write and drains newer text with the same ID', async () => {
  const first = deferred<AtlasNote>()
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockImplementationOnce(() => first.promise)
    .mockImplementation(async request => row(request))
  const { view, controller } = setup(write, async () => undefined)
  view.actions.edit('first')
  const saving = controller.save()
  expect(view.getSnapshot().busy).toBe(true)
  view.actions.edit('first plus second')
  expect(view.getSnapshot().text).toBe('first plus second')
  first.resolve(row(write.mock.calls[0]![0]))
  expect(await saving).toBe(true)
  expect(write.mock.calls.map(([request]) => ({ id: request.id, version: request.ifVersion, text: request.text })))
    .toEqual([{ id, version: null, text: 'first' }, { id, version: 1, text: 'first plus second' }])
  expect(view.getSnapshot()).toMatchObject({ text: 'first plus second', status: 'saved', open: true })
})
it('reads back a committed write after transport failure without duplicating it', async () => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite): Promise<AtlasNote> => {
    saved = row(request)
    throw new Error('response lost')
  })
  const { view, controller } = setup(write, async () => saved)
  view.actions.edit('retained')
  expect(await controller.save()).toBe(true)
  expect(await controller.save()).toBe(true)
  expect(write).toHaveBeenCalledTimes(1)
  expect(view.getSnapshot()).toMatchObject({ text: 'retained', status: 'saved' })
})
it('checks an unknown result before writing newer input', async () => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite) => {
    saved = row(request)
    if (request.ifVersion === null) throw new Error('response lost')
    return saved
  })
  const read = vi.fn<() => Promise<AtlasNote | undefined>>().mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async () => saved)
  const { view, controller } = setup(write, read)
  view.actions.edit('first')
  expect(await controller.save()).toBe(false)
  expect(view.getSnapshot().status).toBe('unknown')
  view.actions.edit('newer local text')
  expect(await controller.save()).toBe(true)
  expect(read).toHaveBeenCalledTimes(2)
  expect(write.mock.calls.map(([request]) => request.ifVersion)).toEqual([null, 1])
  expect(view.getSnapshot()).toMatchObject({ text: 'newer local text', status: 'saved' })
})
it('stops at a content-library version conflict and retains both versions', async () => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite) => {
    if (request.ifVersion !== (saved?.version ?? null)) throw new Error('conflict')
    saved = row(request)
    return saved
  })
  const { view, controller } = setup(write, async () => saved)
  view.actions.edit('baseline')
  await controller.save()
  saved = { ...saved!, text: 'edited in content library', version: 2, color: 'pink' }
  view.actions.edit('local draft')
  expect(await controller.save()).toBe(false)
  expect(view.getSnapshot()).toMatchObject({ status: 'conflict', text: 'local draft' })
  expect(await controller.save()).toBe(false)
  expect(write).toHaveBeenCalledTimes(2)
  controller.useSaved()
  expect(view.getSnapshot()).toMatchObject({ status: 'saved', text: 'edited in content library', notice: false })
  view.actions.edit('new local edit')
  expect(await controller.save()).toBe(true)
  expect(write.mock.lastCall?.[0]).toMatchObject({ ifVersion: 2, color: 'pink' })
})
it('retains the first draft image owner when its conflict copy needs a retry', async () => {
  const copyId = 'note-copy' as NoteId
  let latest: AtlasNote | undefined
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>()
    .mockImplementationOnce(async (request) => {
      latest = { ...row(request), version: 2, text: 'changed in the content library' }
      throw new Error('response lost')
    }).mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async request => row(request))
  const view = createCaptureStore().create()
  view.actions.preferences(true, true, true)
  const controller = new CaptureController(view, { write, read: async noteId => noteId === id ? latest : undefined,
    id: vi.fn<() => NoteId>().mockReturnValueOnce(id).mockReturnValue(copyId), delay: () => 600 })
  controllers.push(controller)
  expect(controller.imageTarget()).toBe(id)
  view.actions.edit('Keep this image ![pasted](atlas-image:sha256:pasted)')
  expect(await controller.save()).toBe(false)
  expect(view.getSnapshot().status).toBe('conflict')
  expect(await controller.saveCopy()).toBe(false)
  expect(write.mock.lastCall?.[0]).toMatchObject({ id: copyId, ifVersion: null, copyFrom: id,
    text: 'Keep this image ![pasted](atlas-image:sha256:pasted)' })
  expect(view.getSnapshot().status).toBe('failed')
  expect(await controller.save()).toBe(true)
  expect(write.mock.lastCall?.[0]).toMatchObject({ id: copyId, ifVersion: null, copyFrom: id })
  expect(view.getSnapshot()).toMatchObject({ noteId: copyId, status: 'saved',
    text: 'Keep this image ![pasted](atlas-image:sha256:pasted)' })
})
it.each(['copy', 'saved'] as const)('blocks the conflict %s action while an image is uploading', async (action) => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite) => {
    if (request.ifVersion !== (saved?.version ?? null)) throw new Error('conflict')
    saved = row(request); return saved
  })
  const { view, controller } = setup(write, async () => saved)
  view.actions.edit('baseline'); await controller.save()
  saved = { ...saved!, text: 'remote edit', version: 2 }
  view.actions.edit('local draft'); await controller.save()
  view.actions.images(true)
  const before = view.getSnapshot()
  if (action === 'copy') expect(await controller.saveCopy()).toBe(false)
  else controller.useSaved()
  expect(view.getSnapshot()).toEqual(before)
  view.actions.images(false)
})
it.each([false, true])('handles a deleted source without losing image references: %s', async (withImage) => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite) => {
    if (request.ifVersion !== (saved?.version ?? null) || request.copyFrom !== undefined && saved === undefined) throw new Error('conflict')
    saved = row(request); return saved
  })
  const { view, controller } = setup(write, async () => saved)
  view.actions.edit(withImage ? '![image](atlas-image:owned)' : 'text only')
  await controller.save()
  saved = undefined
  view.actions.edit(view.getSnapshot().text + ' plus retained edit')
  expect(await controller.save()).toBe(false)
  const draft = view.getSnapshot().text
  expect(await controller.saveCopy()).toBe(!withImage)
  expect(view.getSnapshot()).toMatchObject({ text: draft, status: withImage ? 'source-missing' : 'saved' })
  if (withImage) {
    expect(write).toHaveBeenCalledTimes(2)
    controller.discardMissing()
    expect(view.getSnapshot()).toMatchObject({ text: '', status: 'empty', noteId: null })
    view.actions.edit('new note after preserving the old draft')
    expect(await controller.save()).toBe(true)
  }
  else expect(write.mock.lastCall?.[0].copyFrom).toBeUndefined()
})
it('does not clear the current note when starting another note fails to save', async () => {
  const { view, controller } = setup(async () => { throw new Error('offline') }, async () => undefined)
  view.actions.edit('keep me')
  expect(await controller.newNote()).toBe(false)
  expect(view.getSnapshot()).toMatchObject({ text: 'keep me', open: true, status: 'failed' })
})
it('saves the current draft before opening a captured answer', async () => {
  const write = vi.fn(async (request: NoteWrite) => row(request))
  const { view, controller } = setup(write, async () => undefined)
  view.actions.edit('keep my thought')
  const captured = { ...row({ ifVersion: null, title: 'Answer', text: '**Answer**', color: 'blue', pinned: true, assets: [] }), id: 'captured' as NoteId }
  expect(await controller.openNote(captured)).toBe(true)
  expect(write.mock.lastCall?.[0].text).toBe('keep my thought')
  expect(view.getSnapshot()).toMatchObject({ text: '**Answer**', noteId: captured.id, open: true })
  view.actions.edit('Edited answer')
  await controller.save()
  expect(write.mock.lastCall?.[0]).toMatchObject({ id: captured.id, ifVersion: 1, color: 'blue', pinned: true })
})
it('retains the draft when switching to a captured answer cannot save', async () => {
  const { view, controller } = setup(async () => { throw new Error('offline') }, async () => undefined)
  view.actions.edit('unsaved thought')
  expect(await controller.openNote(row({ ifVersion: null, title: 'Answer', text: 'Answer', color: 'neutral', pinned: false, assets: [] }))).toBe(false)
  expect(view.getSnapshot()).toMatchObject({ text: 'unsaved thought', status: 'failed', open: true })
})
it('keeps edits made while reopening the same captured answer', async () => {
  const pending = deferred<AtlasNote>()
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockImplementationOnce(() => pending.promise)
    .mockImplementation(async request => row(request))
  const { view, controller } = setup(write, async () => undefined)
  const captured = row({ ifVersion: null, title: 'Answer', text: 'Answer', color: 'neutral', pinned: false, assets: [] })
  await controller.openNote(captured)
  const generation = view.getSnapshot().generation
  view.actions.edit('First edit')
  const reopening = controller.openNote(captured)
  view.actions.edit('Latest edit')
  pending.resolve(row(write.mock.calls[0]![0]))
  expect(await reopening).toBe(true)
  expect(view.getSnapshot()).toMatchObject({ text: 'Latest edit', status: 'saved', generation })
  expect((await controller.savedNote())?.text).toBe('Latest edit')
})
it('opens a newer saved revision when the current captured answer is clean', async () => {
  const { view, controller } = setup(async request => row(request), async () => undefined)
  const note = row({ ifVersion: null, title: 'Answer', text: 'First answer', color: 'neutral', pinned: false, assets: [] })
  await controller.openNote(note)
  await controller.openNote({ ...note, version: 2, text: 'Edited in the library', color: 'blue' })
  expect(view.getSnapshot()).toMatchObject({ text: 'Edited in the library', status: 'saved' })
  view.actions.edit('Next edit')
  expect((await controller.savedNote())?.version).toBe(3)
})
it('keeps the title and resize handle reachable after viewport shrink', () => {
  expect(captureGeometry({ x: 1800, y: 900, width: 800, height: 600 }, 390, 700, 32))
    .toEqual({ x: 12, y: 88, width: 366, height: 600 })
  const tiny = captureGeometry({ x: -100, y: -100, width: 1000, height: 1000 }, 390, 230, 32)
  expect(tiny).toEqual({ x: 12, y: 32, width: 366, height: 186 })
})
