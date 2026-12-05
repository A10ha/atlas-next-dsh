/**
 * 原生附件由共享资源层按需读取，不进入 Bot 目录快照。
 * @module
 */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { ChannelDeliveryId } from '@deepseek-ai/dsh-atlas-channels/types'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** 当前预览所需的原生附件图片。 */
    'atlas-bot-image': { dataUrl: string; name: string }
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** 资源地址没有指定有效投递图片。 */
    'atlas-bot-image/invalid-address': Record<string, never>
    /** 读取图片时连接中断。 */
    'atlas-bot-image/read-failed': Record<string, never>
  }
}

/**
 * 为一张实际投递图片构造共享资源地址。
 * @param deliveryId 已持久化的投递身份。
 * @param kind 入站或回复图片。
 * @param index 图片在对应列表中的位置。
 * @returns 只包含引用的资源地址。
 */
export function botImageAddress(deliveryId: ChannelDeliveryId, kind: 'incoming' | 'reply', index: number): string {
  return `dsh-resource://atlas-bot-image/${encodeURIComponent(deliveryId)}/${kind}/${index}`
}

/**
 * 通过原生附件预览接口读取图片，保留 Host 的失败代码。
 * @param remote Bot 图片预览接口。
 * @returns 最后一个消费者退出时停止接收结果的资源提供者。
 */
export function botImageProvider(remote: Pick<ClientRemote['atlasChannels'], 'imagePreview'>): ResourceProvider<'atlas-bot-image'> {
  return {
    protocol: 'atlas-bot-image',
    async *open(address, { signal }) {
      const aborted = (): boolean => signal.aborted
      if (aborted()) return
      let target: { deliveryId: ChannelDeliveryId; kind: 'incoming' | 'reply'; index: number }
      try {
        const url = new URL(address)
        const [encodedId, kind, rawIndex, ...rest] = url.pathname.slice(1).split('/')
        const index = Number(rawIndex)
        if (url.protocol !== 'dsh-resource:' || url.hostname !== 'atlas-bot-image' || !encodedId ||
          (kind !== 'incoming' && kind !== 'reply') || rawIndex === undefined || !/^\d+$/.test(rawIndex) ||
          !Number.isSafeInteger(index) || rest.length !== 0) throw new Error('Invalid image resource address')
        target = { deliveryId: decodeURIComponent(encodedId) as ChannelDeliveryId, kind, index }
      } catch (_error) {
        yield { ok: false, error: new RemoteError('atlas-bot-image/invalid-address', 'Invalid image resource address.', {}) }
        return
      }
      try {
        const result = await remote.imagePreview(target.deliveryId, target.kind, target.index, signal)
        if (!aborted()) yield result
      } catch (error) {
        if (!aborted()) yield {
          ok: false,
          error: remoteErrorOf(error) ?? new RemoteError('atlas-bot-image/read-failed', 'Image preview could not be read.', {}),
        }
      }
    },
  }
}
