/** 浏览器图片只在上传时编码，持久正文使用原生附件引用。 @module */
import type { EncodedImageAttachment, ImageMediaType } from '@deepseek-ai/dsh-attachment/types'

/** 将剪贴板或文件选择的图片交给现有 Host 图片准入。
 * @param file 用户选中的浏览器文件。
 * @param signal 编辑器关闭或取消上传。
 * @returns 仅供上传的图片编码；格式和大小由 Host 再次核验。
 */
export function encodeNoteImage(file: File, signal: AbortSignal): Promise<EncodedImageAttachment> {
  const mediaType: ImageMediaType | undefined = file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp' || file.type === 'image/gif' ? file.type : undefined
  if (mediaType === undefined) return Promise.reject(new Error('Unsupported note image'))
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => { reader.abort() }
    const cleanup = () => { signal.removeEventListener('abort', abort) }
    reader.onload = () => {
      cleanup()
      const result = reader.result
      if (typeof result !== 'string') { reject(new Error('Image could not be read')); return }
      resolve({ mediaType, data: result.slice(result.indexOf(',') + 1), name: file.name })
    }
    reader.onerror = () => { cleanup(); reject(reader.error ?? new Error('Image could not be read')) }
    reader.onabort = () => { cleanup(); reject(new Error('Image upload cancelled')) }
    signal.addEventListener('abort', abort, { once: true })
    reader.readAsDataURL(file)
  })
}
