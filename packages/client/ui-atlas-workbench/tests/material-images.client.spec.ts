/** 图片资源只读取当前正文引用，并由 Host 核对保存或暂存归属。 */
import { expect, it, vi } from 'vitest'
import type { AtlasNote, NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { materialImagesAddress, materialImagesProvider } from '../src/client/material-images.ts'

function note(text: string, ids: string[]): AtlasNote {
  return { id: 'note' as NoteId, version: 1, title: 'Material', text, assets: [], color: 'neutral', pinned: false, updatedAt: 0,
    images: ids.map(id => ({ attachmentId: id as AttachmentId, mediaType: 'image/png', bytes: 1, width: 1, height: 1 })) }
}

it('loads only the remaining referenced image from a record with 101 historical attachments', async () => {
  const ids = Array.from({ length: 101 }, (_, index) => `image-${index}`)
  const saved = note(`![Current](atlas-image:${ids[100]})`, ids)
  const imagePreview = vi.fn().mockResolvedValue({ ok: true, value: 'data:current' })
  const resource = materialImagesProvider({ imagePreview })
  const signal = new AbortController().signal
  const result = await resource.open(materialImagesAddress(saved), { signal })[Symbol.asyncIterator]().next()
  expect(result.value).toEqual({ ok: true, value: { sources: { 'atlas-image:image-100': 'data:current' }, failed: [] } })
  expect(imagePreview).toHaveBeenCalledExactlyOnceWith(saved.id, ids[100], signal)
})

it('reads an uploaded image for an unsaved draft using its stable owner', async () => {
  const id = 'draft/one' as NoteId
  const imagePreview = vi.fn().mockResolvedValue({ ok: true, value: 'data:pending' })
  const resource = materialImagesProvider({ imagePreview })
  const signal = new AbortController().signal
  const address = materialImagesAddress(null, '![Pasted](atlas-image:sha256:pending)', id)
  const result = await resource.open(address, { signal })[Symbol.asyncIterator]().next()
  expect(result.value).toEqual({ ok: true, value: { sources: { 'atlas-image:sha256:pending': 'data:pending' }, failed: [] } })
  expect(imagePreview).toHaveBeenCalledExactlyOnceWith(id, 'sha256:pending', signal)
})

it('reads every image when the current document really contains 101 image references', async () => {
  const ids = Array.from({ length: 101 }, (_, index) => `image-${index}`)
  const saved = note(ids.map(id => `![Image](atlas-image:${id})`).join('\n\n'), ids)
  const imagePreview = vi.fn(async (_id: NoteId, attachment: AttachmentId) => ({ ok: true as const, value: `data:${attachment}` }))
  const resource = materialImagesProvider({ imagePreview })
  const result = await resource.open(materialImagesAddress(saved), { signal: new AbortController().signal })[Symbol.asyncIterator]().next()
  expect(result.value).toEqual({ ok: true, value: {
    sources: Object.fromEntries(ids.map(id => [`atlas-image:${id}`, `data:${id}`])), failed: [],
  } })
  expect(imagePreview).toHaveBeenCalledTimes(101)
})

it('uses the supplied document, deduplicates images, and ignores code examples and external images', () => {
  const saved = note('![Current](atlas-image:current)', ['current', 'original'])
  const text = '![Original](<atlas-image:original>)\n\n![Again](atlas-image:original)\n\n' +
    '`![Example](atlas-image:inline-code)`\n\n```md\n![Example](atlas-image:fenced-code)\n```\n\n![Remote](https://example.com/image.png)'
  const url = new URL(materialImagesAddress(saved, text))
  expect(url.searchParams.get('images')).toBe('original')
  expect(materialImagesAddress(saved, '')).toBe('')
  expect(materialImagesAddress(null, text)).toBe('')
})

it('keeps successful previews when the Host refuses another image', async () => {
  const imagePreview = vi.fn(async (_id: NoteId, attachment: AttachmentId) => attachment === 'owned' ?
    { ok: true as const, value: 'data:owned' } :
    { ok: false as const, error: new RemoteError('atlas-material/invalid', 'Missing image', { reason: 'missing-image' }) })
  const resource = materialImagesProvider({ imagePreview })
  const saved = note('![Owned](atlas-image:owned)\n\n![Missing](atlas-image:missing)', ['owned'])
  const result = await resource.open(materialImagesAddress(saved), { signal: new AbortController().signal })[Symbol.asyncIterator]().next()
  expect(result.value).toEqual({ ok: true, value: { sources: { 'atlas-image:owned': 'data:owned' }, failed: ['missing'] } })
})

it('does not publish a late preview after the last consumer closes', async () => {
  const read = Promise.withResolvers<RemoteResult<string>>()
  const signal = new AbortController()
  const resource = materialImagesProvider({ imagePreview: () => read.promise })
  const saved = note('![Image](atlas-image:owned)', ['owned'])
  const pending = resource.open(materialImagesAddress(saved), { signal: signal.signal })[Symbol.asyncIterator]().next()
  signal.abort()
  read.resolve({ ok: true, value: 'data:late' })
  expect(await pending).toEqual({ done: true, value: undefined })
})
