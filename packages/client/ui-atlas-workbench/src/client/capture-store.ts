/** 应用运行期间共享的便签视图与草稿；持久素材由控制器管理。 @module */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'

/** 便签的保存反馈。 */
export type CaptureStatus = 'empty' | 'dirty' | 'saving' | 'saved' | 'failed' | 'unknown' | 'conflict' | 'source-missing'
/** 面板位置由视口校准，关闭与页面切换不重置。 */
export interface CaptureGeometry { x: number; y: number; width: number; height: number }
/** 当前应用内唯一便签视图。 */
export interface CaptureState {
  open: boolean
  minimized: boolean
  enabled: boolean
  ready: boolean
  writable: boolean
  text: string
  noteId: NoteId | null
  generation: number
  busy: boolean
  uploading: boolean
  notice: boolean
  status: CaptureStatus
  focus: number
  geometry: CaptureGeometry | null
}
type CaptureActions = {
  open: (draft: CaptureState) => void
  close: (draft: CaptureState) => void
  minimize: (draft: CaptureState) => void
  edit: (draft: CaptureState, text: string) => void
  progress: (draft: CaptureState, status: CaptureStatus, busy: boolean) => void
  preferences: (draft: CaptureState, enabled: boolean, ready: boolean, writable: boolean) => void
  replace: (draft: CaptureState, text: string, noteId?: NoteId) => void
  bind: (draft: CaptureState, noteId: NoteId) => void
  move: (draft: CaptureState, geometry: CaptureGeometry) => void
  dismiss: (draft: CaptureState) => void
  resetPosition: (draft: CaptureState) => void
  images: (draft: CaptureState, uploading: boolean) => void
}
/**
 * 为侧栏、快捷键和根浮层创建共享视图。
 * @returns 草稿及纯视图操作。
 */
export function createCaptureStore(): EngineStoreHandle<CaptureState, CaptureActions> {
  return defineStore({
    init: (): CaptureState => ({ open: false, minimized: false, enabled: true, ready: false, writable: false,
      text: '', noteId: null, generation: 0, busy: false, uploading: false, notice: false, status: 'empty', focus: 0, geometry: null }),
    actions: {
      open: (d) => { if (d.enabled && d.ready) { d.open = true; d.minimized = false; d.focus++ } },
      close: (d) => { d.open = false },
      minimize: (d) => { d.minimized = true },
      edit: (d, text: string) => { if (d.text === text) return; d.text = text; if (d.status === 'saved' || d.status === 'empty') d.status = 'dirty' },
      progress: (d, status: CaptureStatus, busy: boolean) => { d.status = status; d.busy = busy; d.notice = ['failed', 'unknown', 'conflict', 'source-missing'].includes(status) },
      preferences: (d, enabled: boolean, ready: boolean, writable: boolean) => {
        d.enabled = enabled; d.ready = ready; d.writable = writable
        if (!enabled) d.open = false
      },
      replace: (d, text: string, noteId?: NoteId) => { d.text = text; d.noteId = noteId ?? null; d.generation++; d.status = text === '' ? 'empty' : 'saved'; d.notice = false },
      bind: (d, noteId: NoteId) => { d.noteId = noteId },
      move: (d, geometry: CaptureGeometry) => { d.geometry = geometry },
      dismiss: (d) => { d.notice = false },
      resetPosition: (d) => { d.geometry = null },
      images: (d, uploading: boolean) => { d.uploading = uploading },
    },
  })
}
/** 注册拥有的单一草稿实例。 */
export type CaptureInstance = ReturnType<ReturnType<typeof createCaptureStore>['create']>
