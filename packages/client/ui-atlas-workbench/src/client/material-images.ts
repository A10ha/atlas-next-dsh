/** 素材图片通过共享资源读取，持久正文只保存原生附件标识。 @module */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { AtlasNote, NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { defaultMarkdownParser } from '@tiptap/pm/markdown'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** 编辑器或详情当前需要的素材图片，不写入目录与草稿。 */
    'atlas-material-images': { sources: Record<string, string>; failed: string[] }
  }
}

/** 为当前正文实际引用的原生图片构造资源地址，不加载历史附件。
 * @param note 已保存的素材，新草稿可为空。
 * @param value 当前编辑或来源正文，省略时使用已保存正文。
 * @param ownerId 新草稿或素材的稳定标识，省略时使用素材标识。
 * @returns 没有归属或图片引用时为空，否则只包含素材和去重的图片标识。
 */
export function materialImagesAddress(note: AtlasNote | null, value = note?.text ?? '', ownerId?: NoteId): string {
  const owner = ownerId ?? note?.id
  if (owner === undefined) return ''
  const images = new Set<string>()
  defaultMarkdownParser.parse(value).descendants((node) => {
    const source = node.type.name === 'image' ? String(node.attrs.src) : ''
    if (source.startsWith('atlas-image:') && source.length > 12) images.add(source.slice(12))
  })
  if (images.size === 0) return ''
  return `dsh-resource://atlas-material-images/${encodeURIComponent(owner)}?images=${encodeURIComponent([...images].join(','))}`
}

/** 注册按素材归属核验的图片资源；最后一个视图退出时取消读取。
 * @param remote 原生素材图片接口。
 * @returns 每次打开仅发布已完成读取的图片，不把临时地址写回素材。
 */
export function materialImagesProvider(remote: Pick<ClientRemote['atlasWorkbench'], 'imagePreview'>): ResourceProvider<'atlas-material-images'> {
  return { protocol: 'atlas-material-images', async *open(address, { signal }) {
    let id: NoteId; let images: AttachmentId[]
    try {
      const url = new URL(address)
      const path = url.pathname.slice(1)
      const values = url.searchParams.get('images')?.split(',')
      if (url.protocol !== 'dsh-resource:' || url.hostname !== 'atlas-material-images' || !path || path.includes('/') ||
        !values?.length || values.some(value => !value) || url.hash || url.username || url.password) throw new Error('Invalid material image address')
      id = decodeURIComponent(path) as NoteId
      images = [...new Set(values)] as AttachmentId[]
    } catch (_error: unknown) {
      yield { ok: false, error: new RemoteError('atlas-material/invalid', 'Invalid image resource', { reason: 'missing-image' }) }
      return
    }
    const sources: Record<string, string> = {}; const failed: string[] = []
    for (const image of images) {
      if (signal.aborted) return
      try {
        const result = await remote.imagePreview(id, image, signal)
        if (result.ok) sources[`atlas-image:${image}`] = result.value
        else failed.push(image)
      } catch (_error: unknown) { failed.push(image) }
    }
    if (!signal.aborted) yield { ok: true, value: { sources, failed } }
  } }
}
