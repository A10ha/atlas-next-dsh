import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ChannelDeliveryId } from '@deepseek-ai/dsh-atlas-channels/types'
import { botImageAddress, botImageProvider } from '../src/client/image-resource.ts'

describe('Bot image resource ownership', () => {
  it('passes native attachment references and Host failure codes through the shared resource', async () => {
    const error = new RemoteError('atlas-bot-image/read-failed', 'Image not found.', {})
    const imagePreview = vi.fn().mockResolvedValue({ ok: false, error })
    const controller = new AbortController()
    const resource = botImageProvider({ imagePreview })
    const id = 'delivery/one' as ChannelDeliveryId
    const result = await resource.open(botImageAddress(id, 'reply', 2), { signal: controller.signal })[Symbol.asyncIterator]().next()
    expect(result.value).toEqual({ ok: false, error })
    expect(imagePreview).toHaveBeenCalledWith(id, 'reply', 2, controller.signal)
    const invalid = await resource.open('dsh-resource://atlas-bot-image/bot/reply/-1', { signal: controller.signal })[Symbol.asyncIterator]().next()
    expect(invalid.value).toMatchObject({ ok: false, error: { code: 'atlas-bot-image/invalid-address' } })
    expect(imagePreview).toHaveBeenCalledTimes(1)
  })

  it('discards a late preview after its last consumer closes', async () => {
    const read = Promise.withResolvers<RemoteResult<{ dataUrl: string; name: string }>>()
    const controller = new AbortController()
    const resource = botImageProvider({ imagePreview: () => read.promise })
    const pending = resource.open(botImageAddress('delivery' as ChannelDeliveryId, 'incoming', 0), { signal: controller.signal })[Symbol.asyncIterator]().next()
    controller.abort()
    read.resolve({ ok: true, value: { dataUrl: 'data:image/png;base64,c3ludGhldGlj', name: 'image.png' } })
    expect(await pending).toEqual({ done: true, value: undefined })
  })
})
