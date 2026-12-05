// @vitest-environment jsdom
/** 手动素材编辑跨页面保留草稿，并核对丢失响应和真实版本冲突。 */
import { afterEach, expect, it, vi } from 'vitest'
import type { AtlasNote, NoteId, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import { MaterialEditorController, newMaterialWorkspace } from '../src/client/material-editor.ts'
import type { MaterialWorkspace } from '../src/client/material-editor.ts'

const id = 'material-1' as NoteId
const base: AtlasNote = { id, version: 1, title: 'Title', text: 'Saved text', color: 'blue', pinned: true, assets: [], updatedAt: 1 }
const controllers: MaterialEditorController[] = []
afterEach(async () => { await Promise.all(controllers.splice(0).map(controller => controller.dispose())) })
function row(request: NoteWrite): AtlasNote {
  return { ...request, id: request.id ?? id, version: (request.ifVersion ?? 0) + 1, updatedAt: 2 }
}
function setup(write: (request: NoteWrite) => Promise<AtlasNote>, read: (noteId: NoteId) => Promise<AtlasNote | undefined>) {
  const controller = new MaterialEditorController({ write, read })
  controllers.push(controller)
  return controller
}
function workspace(controller: MaterialEditorController): MaterialWorkspace {
  const current = controller.store.getSnapshot().workspace
  if (current === null) throw new Error('Expected a retained material workspace')
  return current
}

it('retains one workspace and merges same-session patches into the latest fields', () => {
  const write = vi.fn(async (request: NoteWrite) => row(request))
  const controller = setup(write, async () => undefined)
  controller.open(base)
  const initial = workspace(controller)
  controller.open({ ...base, id: 'other' as NoteId })
  controller.update(initial, { draft: { title: 'Latest title' } })
  controller.update(initial, { draft: { text: 'Late image callback text' }, reference: '/file.md' })
  expect(workspace(controller)).toMatchObject({ draft: { id, title: 'Latest title', text: 'Late image callback text' }, reference: '/file.md' })
  expect(controller.hasUnsaved()).toBe(true)
  expect(write).not.toHaveBeenCalled()
  controller.discard()
  controller.update(initial, { uploading: false })
  expect(controller.store.getSnapshot().workspace).toBeNull()
  controller.open(base)
  controller.update(initial, { draft: { text: 'Old page callback' } })
  expect(workspace(controller).draft.text).toBe(base.text)
})

it.each([null, base])('confirms a committed save after its response is lost (%s)', async (note) => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite) => { saved = row(request); throw new Error('response lost') })
  const controller = setup(write, async () => saved)
  const initial = newMaterialWorkspace(note)
  controller.update(initial, { draft: { text: 'Edited text' } })
  expect(await controller.save(initial)).toMatchObject({ id: initial.draft.id, text: 'Edited text', version: (note?.version ?? 0) + 1 })
  expect(write).toHaveBeenCalledTimes(1)
  expect(controller.store.getSnapshot().workspace).toBeNull()
  controller.update(initial, { uploading: false })
  expect(controller.store.getSnapshot().workspace).toBeNull()
})

it('reads an unknown commit before saving later edits with the acknowledged version', async () => {
  let saved: AtlasNote | undefined
  const write = vi.fn(async (request: NoteWrite) => {
    saved = row(request)
    if (request.ifVersion === null) throw new Error('response lost')
    return saved
  })
  const read = vi.fn<(noteId: NoteId) => Promise<AtlasNote | undefined>>().mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async () => saved)
  const controller = setup(write, read), initial = newMaterialWorkspace(null)
  controller.update(initial, { draft: { text: 'First text' } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(controller.store.getSnapshot()).toMatchObject({ status: 'unknown', busy: false })
  controller.update(initial, { draft: { title: 'Latest title', text: 'Newer text' } })
  expect(await controller.save(initial)).toMatchObject({ text: 'Newer text', title: 'Latest title', version: 2 })
  expect(write.mock.calls.map(([request]) => request.ifVersion)).toEqual([null, 1])
  expect(read).toHaveBeenCalledTimes(2)
  expect(controller.store.getSnapshot().workspace).toBeNull()
})

it('retains a real conflict until the user explicitly accepts the newer saved version', async () => {
  const latest = { ...base, version: 2, text: 'Library edit' }
  const write = vi.fn(async (_request: NoteWrite): Promise<AtlasNote> => { throw new Error('conflict') })
  const controller = setup(write, async () => latest), initial = newMaterialWorkspace(base)
  controller.update(initial, { draft: { text: 'Local image ![](atlas-image:pending)' } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(controller.store.getSnapshot()).toMatchObject({ status: 'conflict', latest,
    workspace: { draft: { text: 'Local image ![](atlas-image:pending)' } } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(write).toHaveBeenCalledTimes(1)
  controller.useSaved()
  controller.update(initial, { draft: { text: 'Late local callback' } })
  expect(workspace(controller).draft.text).toBe('Library edit')
  expect(controller.hasUnsaved()).toBe(false)
})

it('retries a confirmed uncommitted save with current text and the same identity', async () => {
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async request => row(request))
  const controller = setup(write, async () => undefined), initial = newMaterialWorkspace(null)
  controller.update(initial, { draft: { text: 'First text' } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(controller.store.getSnapshot().status).toBe('failed')
  controller.update(initial, { draft: { text: 'Current text' } })
  expect(await controller.save(initial)).toMatchObject({ text: 'Current text', id: initial.draft.id })
  expect(write.mock.calls.map(([request]) => request.id)).toEqual([initial.draft.id, initial.draft.id])
})

it('blocks close and switches during uploads or writes and retains a newly started upload', async () => {
  const pending = Promise.withResolvers<AtlasNote>()
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockImplementationOnce(() => pending.promise)
    .mockImplementation(async request => row(request))
  const controller = setup(write, async () => undefined), initial = newMaterialWorkspace(null)
  controller.update(initial, { draft: { text: 'Retained' }, uploading: true })
  expect(await controller.save(initial)).toBeUndefined()
  controller.discard(); controller.open(base)
  expect(workspace(controller).draft.id).toBe(initial.draft.id)
  expect(write).not.toHaveBeenCalled()
  controller.update(initial, { uploading: false })
  const saving = controller.save(initial)
  controller.discard(); controller.open(base)
  expect(await controller.save(initial)).toBeUndefined()
  expect(await controller.copy()).toBeUndefined()
  controller.update(initial, { uploading: true })
  const request = write.mock.calls[0]?.[0]
  if (request === undefined) throw new Error('Expected an in-flight save')
  pending.resolve(row(request))
  expect(await saving).toBeUndefined()
  expect(workspace(controller)).toMatchObject({ uploading: true, draft: { ifVersion: 1, text: 'Retained' } })
  controller.update(initial, { uploading: false, draft: { text: 'Retained ![new](atlas-image:new)' } })
  expect(await controller.save(initial)).toMatchObject({ text: 'Retained ![new](atlas-image:new)', version: 2 })
})

it('copies a first-draft conflict with its image owner and retains that owner across retry', async () => {
  const initial = newMaterialWorkspace(null)
  const original = { ...base, id: initial.draft.id, version: 2 }
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockRejectedValueOnce(new Error('first conflict'))
    .mockRejectedValueOnce(new Error('copy offline')).mockImplementation(async request => row(request))
  const controller = setup(write, async noteId => noteId === initial.draft.id ? original : undefined)
  controller.update(initial, { draft: { text: 'Local ![image](atlas-image:new)' } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(await controller.copy()).toBeUndefined()
  const copied = workspace(controller)
  expect(copied.draft).toMatchObject({ ifVersion: null, copyFrom: initial.draft.id })
  expect(copied.draft.id).not.toBe(initial.draft.id)
  expect(await controller.save(copied)).toMatchObject({ id: copied.draft.id, text: 'Local ![image](atlas-image:new)' })
  expect(write.mock.calls.slice(1).map(([request]) => [request.id, request.copyFrom]))
    .toEqual([[copied.draft.id, initial.draft.id], [copied.draft.id, initial.draft.id]])
})

it('keeps edits received while checking a conflict-copy source', async () => {
  const source = Promise.withResolvers<AtlasNote>()
  const latest = { ...base, version: 2, text: 'Library edit' }
  const read = vi.fn<(noteId: NoteId) => Promise<AtlasNote | undefined>>().mockResolvedValueOnce(latest)
    .mockImplementationOnce(() => source.promise)
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockRejectedValueOnce(new Error('conflict'))
    .mockImplementation(async request => row(request))
  const controller = setup(write, read), initial = newMaterialWorkspace(base)
  controller.update(initial, { draft: { text: 'Local draft' } })
  await controller.save(initial)
  const copying = controller.copy()
  controller.update(initial, { draft: { title: 'Latest title', text: 'Latest local draft' } })
  source.resolve(latest)
  expect(await copying).toMatchObject({ title: 'Latest title', text: 'Latest local draft' })
  expect(write.mock.lastCall?.[0].copyFrom).toBe(id)
})

it('keeps the original image owner if an upload starts during a copy-source check', async () => {
  const source = Promise.withResolvers<AtlasNote>()
  const latest = { ...base, version: 2, text: 'Library edit' }
  const read = vi.fn<(noteId: NoteId) => Promise<AtlasNote | undefined>>().mockResolvedValueOnce(latest)
    .mockImplementationOnce(() => source.promise).mockResolvedValue(latest)
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockRejectedValueOnce(new Error('conflict'))
    .mockImplementation(async request => row(request))
  const controller = setup(write, read), initial = newMaterialWorkspace(base)
  controller.update(initial, { draft: { text: 'Local draft' } })
  await controller.save(initial)
  const copying = controller.copy()
  controller.update(initial, { uploading: true })
  source.resolve(latest)
  expect(await copying).toBeUndefined()
  expect(workspace(controller)).toMatchObject({ uploading: true, draft: { id } })
  expect(write).toHaveBeenCalledTimes(1)
  controller.update(initial, { uploading: false, draft: { text: 'Local ![image](atlas-image:owned)' } })
  expect(await controller.copy()).toMatchObject({ text: 'Local ![image](atlas-image:owned)' })
  expect(write.mock.lastCall?.[0].copyFrom).toBe(id)
})

it('can preserve plain text as a new material after its original is deleted', async () => {
  const write = vi.fn<(request: NoteWrite) => Promise<AtlasNote>>().mockRejectedValueOnce(new Error('deleted'))
    .mockImplementation(async request => row(request))
  const controller = setup(write, async () => undefined), initial = newMaterialWorkspace(base)
  controller.update(initial, { draft: { text: 'Recovered text' } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(await controller.copy()).toMatchObject({ text: 'Recovered text', version: 1 })
  expect(write.mock.lastCall?.[0].ifVersion).toBeNull()
  expect(write.mock.lastCall?.[0].copyFrom).toBeUndefined()
  expect(write.mock.lastCall?.[0].id).not.toBe(id)
})

it.each(['image', 'source'] as const)('retains the draft if copying would lose its deleted %s', async (kind) => {
  const note: AtlasNote = kind === 'image' ? base : { ...base, source: {
    sessionId: 'session' as NonNullable<AtlasNote['source']>['sessionId'],
    messageId: 'message' as NonNullable<AtlasNote['source']>['messageId'], time: 1, text: 'Original answer',
  } }
  const write = vi.fn(async (_request: NoteWrite): Promise<AtlasNote> => { throw new Error('deleted') })
  const controller = setup(write, async () => undefined), initial = newMaterialWorkspace(note)
  const text = kind === 'image' ? 'Keep ![image](atlas-image:missing)' : 'Keep edited answer'
  controller.update(initial, { draft: { text } })
  expect(await controller.save(initial)).toBeUndefined()
  expect(await controller.copy()).toBeUndefined()
  expect(controller.store.getSnapshot()).toMatchObject({ status: 'source-missing', workspace: { draft: { id, text } } })
  expect(write).toHaveBeenCalledTimes(1)
  expect(controller.hasUnsaved()).toBe(true)
})

it.each(['saved', 'failed'] as const)('waits for an in-flight write on disposal without publishing its late %s result', async (outcome) => {
  const pending = Promise.withResolvers<AtlasNote>()
  const write = vi.fn((_request: NoteWrite) => pending.promise)
  const read = vi.fn(async () => undefined)
  const controller = setup(write, read), initial = newMaterialWorkspace(null)
  controller.update(initial, { draft: { text: 'Retained local content' } })
  const saving = controller.save(initial), before = controller.store.getSnapshot()
  let disposed = false
  const disposal = controller.dispose().then(() => { disposed = true })
  await Promise.resolve()
  expect(disposed).toBe(false)
  const request = write.mock.calls[0]?.[0]
  if (request === undefined) throw new Error('Expected an in-flight save')
  if (outcome === 'saved') pending.resolve(row(request))
  else pending.reject(new Error('late failure'))
  expect(await saving).toBeUndefined()
  await disposal
  expect(controller.store.getSnapshot()).toBe(before)
  expect(read).not.toHaveBeenCalled()
})
