/** 串行保存便签，并核对未知写入及其他编辑器的版本冲突。 @module */
import type { AtlasNote, NoteId, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { CaptureInstance } from './capture-store.ts'
import { matchesSavedNote } from './note-write.ts'

interface CaptureIO {
  write(request: NoteWrite): Promise<AtlasNote>
  read(id: NoteId): Promise<AtlasNote | undefined>
  id(): NoteId
  delay(): number
}
/** 一个稳定素材 ID 对应一次连续记录；失败保留草稿且停止自动重试。 */
export class CaptureController {
  private note: AtlasNote | undefined
  private id: NoteId | undefined
  private savedText = ''
  private copyFrom: NoteId | undefined
  private pending: (NoteWrite & { id: NoteId }) | undefined
  private latest: AtlasNote | undefined
  private work: Promise<boolean> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  private readonly unsubscribe: () => void

  /**
   * 观察草稿，输入停止后保存；外部 IO 保持同一素材存储。
   * @param view 注册拥有的草稿。
   * @param io 版本写入、核对读取和部署间隔。
   */
  constructor(private readonly view: CaptureInstance, private readonly io: CaptureIO) {
    let previous = view.getSnapshot().text
    let uploading = view.getSnapshot().uploading
    this.unsubscribe = view.subscribe(() => {
      const state = view.getSnapshot()
      if (state.text === previous && state.uploading === uploading) return
      previous = state.text
      uploading = state.uploading
      this.cancelTimer()
      if (!state.enabled || !state.ready || state.busy || state.uploading || ['failed', 'unknown', 'conflict', 'source-missing'].includes(state.status)) return
      this.timer = setTimeout(() => { this.timer = undefined; void this.save() }, io.delay())
    })
  }

  /**
   * 检查当前正文的保存状态；空白新草稿无需写入。
   * @returns 正文是否已持久化。
   */
  isSaved(): boolean {
    return !this.view.getSnapshot().uploading && this.pending === undefined && (this.view.getSnapshot().text === this.savedText ||
      (this.id === undefined && this.view.getSnapshot().text.trim() === ''))
  }

  /** 为当前草稿绑定图片归属，不创建素材或修改正文。
   * @returns 当前连续便签使用的稳定标识。
   */
  imageTarget(): NoteId {
    this.id ??= this.io.id()
    this.view.actions.bind(this.id)
    return this.id
  }

  /** 确认保存后提供来源快照，不返回仍在编辑或结果未知的版本。
   * @returns 已保存的素材；保存未确认或空草稿时返回 undefined。
   */
  async savedNote(): Promise<AtlasNote | undefined> {
    if (!await this.save() || !this.isSaved() || this.note === undefined) return undefined
    return structuredClone(this.note)
  }

  /**
   * 等待在途写入并保存期间新增的编辑；未知结果先读取核对。
   * @returns 最新草稿是否已确认保存。
   */
  async save(): Promise<boolean> {
    this.cancelTimer()
    if (this.disposed || this.view.getSnapshot().uploading) return false
    if (this.work !== undefined) {
      const accepted = await this.work
      return accepted ? this.save() : false
    }
    const state = this.view.getSnapshot()
    if (['conflict', 'source-missing'].includes(state.status) || !state.ready) return false
    if (this.isSaved()) return true
    this.work = this.write()
    const accepted = await this.work
    this.work = undefined
    if (this.view.getSnapshot().uploading) return false
    if (accepted && this.view.getSnapshot().text !== this.savedText) return this.save()
    return accepted && this.isSaved()
  }

  private async write(): Promise<boolean> {
    this.view.actions.progress('saving', true)
    if (this.pending !== undefined) {
      const result = await this.reconcile(this.pending)
      if (result !== 'retry') return result === 'saved'
    }
    const text = this.view.getSnapshot().text
    this.id ??= this.io.id()
    this.view.actions.bind(this.id)
    const request: NoteWrite & { id: NoteId } = { id: this.id, ifVersion: this.note?.version ?? null,
      title: this.note?.title ?? text.split('\n').find(line => line.trim() !== '')?.trim().slice(0, 120) ?? '',
      text, color: this.note?.color ?? 'neutral', pinned: this.note?.pinned ?? false, assets: this.note?.assets ?? [],
      ...(this.copyFrom === undefined ? {} : { copyFrom: this.copyFrom }) }
    this.pending = request
    try {
      const note = await this.io.write(request)
      if (this.disposed) return false
      this.accept(note)
      return true
    } catch (_error: unknown) {
      // 写入可能已提交，固定 ID 与观察版本用于核对，不能直接新增或覆盖。
      if (this.disposed) return false
      const result = await this.reconcile(request)
      if (result === 'retry') this.view.actions.progress('failed', false)
      return result === 'saved'
    }
  }

  private async reconcile(request: NoteWrite & { id: NoteId }): Promise<'saved' | 'retry' | 'stopped'> {
    try {
      const note = await this.io.read(request.id)
      if (this.disposed) return 'stopped'
      if (note !== undefined && matchesSavedNote(note, request)) { this.accept(note); return 'saved' }
      if ((note?.version ?? null) === request.ifVersion) { this.pending = undefined; return 'retry' }
      this.latest = note
      this.view.actions.progress('conflict', false)
    } catch (_error: unknown) {
      // 核对失败时保留确切写入快照，重试必须再次读取。
      if (!this.disposed) this.view.actions.progress('unknown', false)
    }
    return 'stopped'
  }

  private accept(note: AtlasNote): void {
    this.note = note; this.id = note.id; this.savedText = note.text; this.pending = undefined
    this.copyFrom = undefined; this.view.actions.bind(note.id)
    this.view.actions.progress(this.view.getSnapshot().text === note.text ? 'saved' : 'dirty', false)
  }

  /** 用已读取的版本替换草稿；只由用户的冲突处理操作调用。 */
  useSaved(): void {
    const state = this.view.getSnapshot()
    if (state.status !== 'conflict' || state.uploading || state.busy || this.latest === undefined) return
    this.pending = undefined; this.note = this.latest; this.id = this.latest.id
    this.savedText = this.latest.text; this.view.actions.replace(this.savedText, this.latest.id)
  }

  /**
   * 保留冲突草稿为新的素材，原记录不变。
   * @returns 新素材是否保存成功。
   */
  async saveCopy(): Promise<boolean> {
    const state = this.view.getSnapshot()
    if (state.status !== 'conflict' || state.uploading || state.busy) return false
    if (this.latest === undefined && (this.note?.source || this.note?.images?.length || state.text.includes('atlas-image:'))) {
      this.view.actions.progress('source-missing', false)
      return false
    }
    this.copyFrom = this.latest === undefined ? undefined : this.note?.id ?? this.id
    this.note = undefined; this.id = undefined; this.pending = undefined; this.savedText = ''
    this.view.actions.progress('dirty', false)
    return this.save()
  }

  /** 用户确认手动保留内容后，放弃已删除来源的草稿；上传和写入期间不清空。 */
  discardMissing(): void {
    const state = this.view.getSnapshot()
    if (state.status !== 'source-missing' || state.uploading || state.busy) return
    this.note = undefined; this.id = undefined; this.pending = undefined; this.latest = undefined
    this.copyFrom = undefined; this.savedText = ''
    this.view.actions.replace('')
  }

  /**
   * 新建便签前确认当前草稿保存，失败时继续显示原草稿。
   * @returns 是否开始新草稿。
   */
  async newNote(): Promise<boolean> {
    if (!await this.save() || this.disposed || !this.isSaved()) return false
    this.note = undefined; this.id = undefined; this.pending = undefined; this.savedText = ''
    this.copyFrom = undefined
    this.view.actions.replace(''); this.view.actions.open()
    return true
  }

  /** 打开已收藏素材前保存当前草稿；失败保留原草稿。
   * @param note 已由 Host 保存的素材。
   * @returns 是否成功切换到该素材。
   */
  async openNote(note: AtlasNote): Promise<boolean> {
    if (!await this.save() || this.disposed || !this.isSaved()) return false
    if (this.note?.id === note.id && this.note.version >= note.version) { this.view.actions.open(); return true }
    this.note = note; this.id = note.id; this.savedText = note.text; this.pending = undefined; this.copyFrom = undefined
    this.view.actions.replace(note.text, note.id); this.view.actions.open()
    return true
  }

  private cancelTimer(): void { if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined } }

  /**
   * 释放计时器与订阅，等待在途远程写入结束且不再发布。
   * @returns 当前写入停止后的完成信号。
   */
  async dispose(): Promise<void> {
    this.disposed = true; this.cancelTimer(); this.unsubscribe()
    await this.work
  }
}
