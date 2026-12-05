/** 桌面随手记窗口与受信任应用页面之间的操作。 @module */
import type { AtlasNote, NoteId, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { AttachmentId, EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
export type { NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'

/** 专用编辑页只通过主窗口访问既有素材服务。 */
export type DesktopCaptureRequest =
  | { kind: 'boot' }
  | { kind: 'write'; note: NoteWrite }
  | { kind: 'read'; id: NoteId }
  | { kind: 'upload'; id: NoteId; image: EncodedImageAttachment }
  | { kind: 'preview'; id: NoteId; attachmentId: AttachmentId }
  | { kind: 'remember'; source: { text: string; label: string } }

/** 素材内容由已有 Remote 返回，窗口不创建第二套应用服务。 */
export interface DesktopCaptureResult {
  boot?: { locale: 'en' | 'zh'; delay: number; enabled: boolean }
  note?: AtlasNote
  image?: ImageAttachmentRef
  preview?: string
}

/** 原生窗口保留编辑页面，关闭窗口只隐藏，不销毁草稿。 */
export interface DesktopCaptureApi {
  readonly isWindow: boolean
  /** 唤起随手记，或打开已保存的素材。 @param noteId 素材标识。 @returns 窗口显示完成。 */
  open(noteId?: NoteId): Promise<void>
  /** 编辑器就绪后接收首次打开的素材。 @returns 待打开的素材标识。 */
  ready(): Promise<NoteId | undefined>
  /** 最小化当前随手记窗口。 @returns 操作完成。 */
  minimize(): Promise<void>
  /** 监听再次唤起窗口。 @param listener 打开素材或聚焦当前草稿。 @returns 取消监听。 */
  onOpen(listener: (noteId?: NoteId) => void): () => void
  /** 调用主窗口的素材服务。 @param request 受支持的素材操作。 @returns 已校验的素材结果。 */
  request(request: DesktopCaptureRequest): Promise<DesktopCaptureResult>
  /** 主窗口连接已有素材服务并预热编辑页。 @param listener 素材操作。 @returns 断开服务。 */
  onRequest(listener: (request: DesktopCaptureRequest) => Promise<DesktopCaptureResult>): () => void
}
