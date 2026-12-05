/** 便签图片通过真实原生附件准入，草稿与持久素材分别核对归属。 @module */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AttachmentLocal from '@deepseek-ai/dsh-attachment-local'
import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import AtlasWorkbench from '../src/index.ts'
import type { NoteId, NoteWrite } from '../src/types.ts'

const png: EncodedImageAttachment = { mediaType: 'image/png', name: 'paste.png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC' }
const gif: EncodedImageAttachment = { mediaType: 'image/gif', name: 'paste.gif',
  data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }
const contexts: Context[] = []
const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function temporary() {
  const root = await mkdtemp(join(tmpdir(), 'atlas-note-images-'))
  roots.push(root)
  return root
}

async function load(root: string) {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, storage: Storage, json: JsonStorage,
    domain: Domain, attachments: AttachmentLocal, atlas: AtlasWorkbench })
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { name: 'cordis:storage' },
    { name: 'cordis:json', config: { root: join(root, 'storage') } },
    { name: 'cordis:domain', config: { backend: 'json' } },
    { name: 'cordis:attachments', config: { dshHome: root } },
    { name: 'cordis:atlas' },
  ]))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)
    .map(entry => entry.options.name)).toEqual([])
  return ctx
}

function draft(id: NoteId, text: string): NoteWrite {
  return { id, ifVersion: null, title: 'Image note', text, color: 'neutral', pinned: false, assets: [] }
}

describe('native image uploads for Atlas notes', () => {
  it('stages deduplicated uploads without publishing a note and restricts previews to their note', async () => {
    const ctx = await load(await temporary())
    const id = brandString<NoteId>('new-draft')
    const changed = vi.fn()
    ctx.on('atlas-workbench/note-changed', changed)
    const foreign = await ctx.attachments.saveImage({ mediaType: gif.mediaType, data: Buffer.from(gif.data, 'base64') })
    const input = { ...png, attachment: foreign }
    const image = await ctx.atlasWorkbench.uploadImage(id, input, new AbortController().signal)
    expect(await ctx.atlasWorkbench.uploadImage(id, png, new AbortController().signal)).toEqual(image)
    expect(image.attachmentId).not.toBe(foreign.attachmentId)
    expect(ctx.atlasWorkbench.catalog().notes).toEqual([])
    expect(changed).not.toHaveBeenCalled()
    expect(await ctx.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal))
      .toBe(`data:image/png;base64,${png.data}`)
    await expect(async () => ctx.atlasWorkbench.imagePreview(brandString<NoteId>('another-note'), image.attachmentId,
      new AbortController().signal)).rejects.toMatchObject({ code: 'atlas-material/invalid', details: { reason: 'missing-image' } })
    await expect(async () => ctx.atlasWorkbench.imagePreview(id, foreign.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
  })

  it('persists only referenced uploads and previews them after a cold restart', async () => {
    const root = await temporary()
    const ctx = await load(root)
    const id = brandString<NoteId>('saved-draft')
    const image = await ctx.atlasWorkbench.uploadImage(id, png, new AbortController().signal)
    const unused = await ctx.atlasWorkbench.uploadImage(id, gif, new AbortController().signal)
    const withoutImage = await ctx.atlasWorkbench.saveNote(draft(id, 'No image reference'))
    expect(withoutImage.images).toBeUndefined()
    const saved = await ctx.atlasWorkbench.saveNote({ ...draft(id, `![Pasted image](atlas-image:${image.attachmentId})`), ifVersion: withoutImage.version })
    expect(saved.images).toEqual([image])
    const preview = await ctx.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal)
    await ctx.fiber.dispose()
    const restored = await load(root)
    expect(restored.atlasWorkbench.catalog().notes).toEqual([saved])
    expect(await restored.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal)).toBe(preview)
    await expect(async () => restored.atlasWorkbench.imagePreview(id, unused.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
  })

  it('retains the original source and images when uploads are added to edits and copies', async () => {
    const ctx = await load(await temporary())
    const id = brandString<NoteId>('captured-answer')
    const originalImage = await ctx.attachments.saveImage({ mediaType: png.mediaType, data: Buffer.from(png.data, 'base64'), name: 'source.png' })
    const source = { sessionId: SessionId('synthetic-source'), messageId: brandString<MessageId>('source-answer'), time: 10, text: 'Original answer' }
    await ctx.atlasWorkbench.restoreBackup(JSON.stringify({ version: 1, flows: [], runs: [], notes: [{
      ...draft(id, source.text), version: 1, updatedAt: 10, source, images: [originalImage],
    }] }))
    const uploaded = await ctx.atlasWorkbench.uploadImage(id, gif, new AbortController().signal)
    const request = { ...draft(id, `Edited ![](atlas-image:${uploaded.attachmentId})`), ifVersion: 1,
      source: { ...source, text: 'Forged source' }, images: [] }
    const edited = await ctx.atlasWorkbench.saveNote(request)
    expect(edited.images).toEqual([originalImage, uploaded])
    expect(edited.source).toEqual(source)
    const copyId = brandString<NoteId>('conflict-copy')
    const duplicate = await ctx.atlasWorkbench.uploadImage(copyId, png, new AbortController().signal)
    expect(duplicate.attachmentId).toBe(originalImage.attachmentId)
    const copy = await ctx.atlasWorkbench.saveNote({ ...draft(copyId, `Copy ![](atlas-image:${duplicate.attachmentId})`), copyFrom: id })
    expect(copy.images).toEqual([originalImage, uploaded])
    expect(copy.source).toEqual(source)
    expect(ctx.atlasWorkbench.catalog().notes.find(note => note.id === id)).toEqual(edited)
  })

  it('preserves a conflicted draft image in a new copy while retaining the original pending preview', async () => {
    const root = await temporary()
    const ctx = await load(root)
    const id = brandString<NoteId>('conflicted-draft')
    const note = await ctx.atlasWorkbench.saveNote(draft(id, 'Initial material'))
    const image = await ctx.atlasWorkbench.uploadImage(id, png, new AbortController().signal)
    const unused = await ctx.atlasWorkbench.uploadImage(id, gif, new AbortController().signal)
    const updated = await ctx.atlasWorkbench.saveNote({ ...draft(id, 'Another edit'), ifVersion: note.version })
    const text = `Unsaved image ![](atlas-image:${image.attachmentId})`
    await expect(ctx.atlasWorkbench.saveNote({ ...draft(id, text), ifVersion: note.version })).rejects.toThrow('version conflict')
    const copyId = brandString<NoteId>('saved-conflict-copy')
    const copy = await ctx.atlasWorkbench.saveNote({ ...draft(copyId, text), copyFrom: id })
    expect(copy.images).toEqual([image])
    expect(ctx.atlasWorkbench.catalog().notes.find(row => row.id === id)).toEqual(updated)
    const preview = `data:image/png;base64,${png.data}`
    expect(await ctx.atlasWorkbench.imagePreview(copyId, image.attachmentId, new AbortController().signal)).toBe(preview)
    expect(await ctx.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal)).toBe(preview)
    await expect(async () => ctx.atlasWorkbench.imagePreview(copyId, unused.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
    const target = await ctx.atlasWorkbench.saveNote(draft(brandString<NoteId>('existing-target'), 'Existing material'))
    const edited = await ctx.atlasWorkbench.saveNote({ ...draft(target.id, text), ifVersion: target.version, copyFrom: id })
    expect(edited.images).toBeUndefined()
    await expect(async () => ctx.atlasWorkbench.imagePreview(target.id, image.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
    await ctx.fiber.dispose()
    const restored = await load(root)
    expect(restored.atlasWorkbench.catalog().notes.find(row => row.id === copyId)).toEqual(copy)
    expect(await restored.atlasWorkbench.imagePreview(copyId, image.attachmentId, new AbortController().signal)).toBe(preview)
  })

  it('allows the same draft to retry refused uploads and failed saves without losing its pending image', async () => {
    const ctx = await load(await temporary())
    const id = brandString<NoteId>('retry-draft')
    await expect(ctx.atlasWorkbench.uploadImage(id, { ...png, data: 'invalid' }, new AbortController().signal))
      .rejects.toMatchObject({ code: 'INVALID_IMAGE_BASE64' })
    expect(ctx.atlasWorkbench.catalog().notes).toEqual([])
    const image = await ctx.atlasWorkbench.uploadImage(id, png, new AbortController().signal)
    const request = draft(id, `![](atlas-image:${image.attachmentId})`)
    await expect(ctx.atlasWorkbench.saveNote({ ...request, ifVersion: 1 })).rejects.toThrow('version conflict')
    const table = ctx.storageDomain.get('atlas_workbench')!.table('notes')
    const put = vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('Controlled storage failure'))
    await expect(ctx.atlasWorkbench.saveNote(request)).rejects.toThrow('Controlled storage failure')
    expect(ctx.atlasWorkbench.catalog().notes).toEqual([])
    expect(await ctx.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal))
      .toBe(`data:image/png;base64,${png.data}`)
    put.mockRestore()
    const saved = await ctx.atlasWorkbench.saveNote(request)
    expect(saved.images).toEqual([image])
    await ctx.atlasWorkbench.deleteNote({ id, ifVersion: saved.version })
    await expect(async () => ctx.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
  })

  it('does not grant a pending reference when the upload is cancelled during native admission', async () => {
    const ctx = await load(await temporary())
    const id = brandString<NoteId>('cancelled-draft')
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    ctx.effect(() => () => { release.resolve(undefined) })
    const admit = ctx.attachments.admitPromptContent.bind(ctx.attachments)
    vi.spyOn(ctx.attachments, 'admitPromptContent').mockImplementationOnce(async (content) => {
      entered.resolve(undefined)
      await release.promise
      return admit(content)
    })
    const controller = new AbortController()
    const task = ctx.atlasWorkbench.uploadImage(id, png, controller.signal)
    const failure = expect(task).rejects.toMatchObject({ name: 'AbortError' })
    await entered.promise
    controller.abort()
    release.resolve(undefined)
    await failure
    const [native] = await admit([{ type: 'image', ...png }])
    if (native?.type !== 'image') throw new Error('Fixture did not admit an image')
    await expect(async () => ctx.atlasWorkbench.imagePreview(id, native.attachment.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
    expect(ctx.atlasWorkbench.catalog().notes).toEqual([])
    expect(await ctx.atlasWorkbench.uploadImage(id, png, new AbortController().signal)).toEqual(native.attachment)
  })

  it('waits for in-flight native admission on unload and drops pending ownership', async () => {
    const root = await temporary()
    const ctx = await load(root)
    const id = brandString<NoteId>('unloaded-draft')
    const previous = await ctx.atlasWorkbench.uploadImage(id, gif, new AbortController().signal)
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    ctx.effect(() => () => { release.resolve(undefined) })
    const admit = ctx.attachments.admitPromptContent.bind(ctx.attachments)
    vi.spyOn(ctx.attachments, 'admitPromptContent').mockImplementationOnce(async (content) => {
      entered.resolve(undefined)
      await release.promise
      return admit(content)
    })
    const task = ctx.atlasWorkbench.uploadImage(id, png, new AbortController().signal)
    const failure = expect(task).rejects.toMatchObject({ name: 'AbortError' })
    await entered.promise
    const fiber = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:atlas')!.fiber!
    const finished = vi.fn()
    const disposing = fiber.dispose().then(finished)
    await Promise.resolve()
    expect(finished).not.toHaveBeenCalled()
    release.resolve(undefined)
    await failure
    await disposing
    expect(finished).toHaveBeenCalledOnce()
    await ctx.fiber.dispose()
    const restored = await load(root)
    expect(restored.atlasWorkbench.catalog().notes).toEqual([])
    await expect(async () => restored.atlasWorkbench.imagePreview(id, previous.attachmentId, new AbortController().signal))
      .rejects.toMatchObject({ code: 'atlas-material/invalid' })
  })
})
