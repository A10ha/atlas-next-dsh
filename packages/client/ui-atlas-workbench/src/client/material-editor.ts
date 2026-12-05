/** 注册生命周期持有的完整素材草稿，手动保存并核对未知写入。 @module */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AtlasNote, NoteId, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import { matchesSavedNote } from './note-write.ts'

/** 页面切换后保留的正文、属性与图片上传状态。 */
export interface MaterialWorkspace {
  note: AtlasNote | null
  draft: NoteWrite & { id: NoteId }
  reference: string
  uploading: boolean
}
/** 保存反馈保留当前草稿，冲突版本只由用户显式采用。 */
export interface MaterialEditorView {
  workspace: MaterialWorkspace | null
  busy: boolean
  status: 'editing' | 'failed' | 'unknown' | 'conflict' | 'source-missing'
  latest: AtlasNote | null
}
interface MaterialIO {
  write(request: NoteWrite): Promise<AtlasNote>
  read(id: NoteId): Promise<AtlasNote | undefined>
}

/** 建立稳定素材标识，不写入或上传内容。
 * @param note 已保存素材；null 表示新建。
 * @returns 独立可编辑草稿。
 */
export function newMaterialWorkspace(note: AtlasNote | null): MaterialWorkspace {
  return { note: note === null ? null : structuredClone(note), reference: '', uploading: false, draft: {
    id: note?.id ?? randomUUID() as NoteId, ifVersion: note?.version ?? null,
    title: note?.title ?? '', text: note?.text ?? '', color: note?.color ?? 'neutral', pinned: note?.pinned ?? false,
    assets: [...note?.assets ?? []],
  } }
}

function requestFor(workspace: MaterialWorkspace): NoteWrite & { id: NoteId } {
  const text = workspace.draft.text.trim()
  return { ...workspace.draft, text, title: workspace.draft.title.trim() || text.split('\n')[0]?.slice(0, 120) || '',
    assets: [...new Set([...workspace.draft.assets, workspace.reference.trim()].filter(Boolean))] }
}

/** 串行手动保存；未知响应和冲突不会清空或覆盖草稿。 */
export class MaterialEditorController {
  /** 注册期间共享的编辑工作区与保存反馈。 */
  readonly store = createSnapshotStore<MaterialEditorView>({ workspace: null, busy: false, status: 'editing', latest: null })
  private pending: (NoteWrite & { id: NoteId }) | undefined
  private work: Promise<AtlasNote | undefined> | undefined
  private disposed = false
  private generation = 0
  // 关闭或换用版本后隔离旧页面回调；同一代次的旧快照仍合并最新字段。
  private readonly generations = new WeakMap<MaterialWorkspace, number>()

  /** @param io 同一素材领域的版本写入与权威读回。 */
  constructor(private readonly io: MaterialIO) {}

  private publish(value: MaterialEditorView): void {
    if (this.disposed) return
    if (value.workspace !== null) this.generations.set(value.workspace, this.generation)
    this.store.set(value)
  }

  private workspace(initial: MaterialWorkspace): MaterialWorkspace | undefined {
    if (this.disposed) return undefined
    const generation = this.generations.get(initial)
    if (generation !== undefined && generation !== this.generation) return undefined
    const current = this.store.getSnapshot().workspace
    if (current !== null && current.draft.id !== initial.draft.id) return undefined
    this.generations.set(initial, this.generation)
    return current ?? initial
  }

  /** 打开素材；已有工作区由用户保存或放弃后才能替换。
   * @param note 已保存素材或空白新素材。
   */
  open(note: AtlasNote | null): void {
    if (this.disposed || this.store.getSnapshot().workspace !== null) return
    this.publish({ workspace: newMaterialWorkspace(note), busy: false, status: 'editing', latest: null })
  }

  /** 合并当前会话的字段更新，旧快照不会覆盖较新的属性。
   * @param initial 产生此次编辑的工作区身份。
   * @param changes 用户字段与图片上传状态。
   */
  update(initial: MaterialWorkspace, changes: { draft?: Partial<MaterialWorkspace['draft']>; reference?: string; uploading?: boolean }): void {
    const workspace = this.workspace(initial)
    if (workspace === undefined) return
    this.publish({ ...this.store.getSnapshot(), workspace: { ...workspace, ...changes,
      draft: { ...workspace.draft, ...changes.draft, id: workspace.draft.id, ifVersion: workspace.draft.ifVersion } } })
  }

  /** 检查是否存在未保存正文、属性、图片或待核对写入。
   * @returns 是否需要保留工作区或阻止关闭应用。
   */
  hasUnsaved(): boolean {
    const { workspace, busy } = this.store.getSnapshot()
    if (workspace === null) return false
    const { note, draft } = workspace
    return busy || workspace.uploading || this.pending !== undefined || workspace.reference !== '' ||
      draft.title !== (note?.title ?? '') || draft.text !== (note?.text ?? '') || draft.color !== (note?.color ?? 'neutral') ||
      draft.pinned !== (note?.pinned ?? false) || JSON.stringify(draft.assets) !== JSON.stringify(note?.assets ?? [])
  }

  /** 保存当前工作区；失败保留草稿，未知结果先读回再重试。
   * @param initial 发起保存的工作区身份。
   * @returns 已确认保存的素材；仍有上传、失败或冲突时返回 undefined。
   */
  async save(initial: MaterialWorkspace): Promise<AtlasNote | undefined> {
    const workspace = this.workspace(initial), state = this.store.getSnapshot()
    if (workspace === undefined || state.busy || workspace.uploading || ['conflict', 'source-missing'].includes(state.status)) return undefined
    this.publish({ ...state, workspace, busy: true, status: 'editing' })
    return this.run(() => this.commit())
  }

  private async run(operation: () => Promise<AtlasNote | undefined>): Promise<AtlasNote | undefined> {
    this.work = operation()
    try { return await this.work } finally {
      this.work = undefined
      if (!this.disposed) this.publish({ ...this.store.getSnapshot(), busy: false })
    }
  }

  private async reconcile(): Promise<AtlasNote | 'retry' | undefined> {
    if (this.disposed) return undefined
    const request = this.pending
    if (request === undefined) return 'retry'
    try {
      const note = await this.io.read(request.id)
      if (note !== undefined && matchesSavedNote(note, request)) return note
      if ((note?.version ?? null) === request.ifVersion) { this.pending = undefined; return 'retry' }
      this.publish({ ...this.store.getSnapshot(), status: 'conflict', latest: note ?? null })
    } catch (_error: unknown) {
      this.publish({ ...this.store.getSnapshot(), status: 'unknown' })
    }
    return undefined
  }

  private accept(note: AtlasNote): boolean {
    const state = this.store.getSnapshot(), workspace = state.workspace
    if (this.disposed || workspace === null) return false
    this.pending = undefined
    if (!workspace.uploading && matchesSavedNote(note, requestFor(workspace))) {
      this.clear()
      return true
    }
    this.publish({ ...state, status: 'editing', latest: null, workspace: { ...workspace, note,
      draft: { ...workspace.draft, ifVersion: note.version } } })
    return false
  }

  private async commit(): Promise<AtlasNote | undefined> {
    if (this.pending !== undefined) {
      const result = await this.reconcile()
      if (result === undefined || this.disposed) return undefined
      if (result !== 'retry' && this.accept(result)) return result
    }
    while (!this.disposed) {
      const workspace = this.store.getSnapshot().workspace
      if (workspace === null || workspace.uploading) return undefined
      const request = requestFor(workspace)
      this.pending = structuredClone(request)
      try {
        const note = await this.io.write(request)
        if (this.accept(note)) return note
      } catch (_error: unknown) {
        const result = await this.reconcile()
        if (result === undefined) return undefined
        if (result === 'retry') { this.publish({ ...this.store.getSnapshot(), status: 'failed' }); return undefined }
        if (this.accept(result)) return result
      }
    }
    return undefined
  }

  /** 为冲突草稿另存副本；缺失的图片或来源不会被静默舍弃。
   * @returns 已确认的新素材，或保留草稿并返回 undefined。
   */
  async copy(): Promise<AtlasNote | undefined> {
    const state = this.store.getSnapshot(), workspace = state.workspace
    if (this.disposed || workspace === null || state.busy || workspace.uploading || !['conflict', 'source-missing'].includes(state.status)) return undefined
    this.publish({ ...state, busy: true })
    return this.run(async () => {
      try {
        const source = await this.io.read(workspace.draft.id)
        const current = this.store.getSnapshot().workspace
        if (this.disposed || current === null || current.uploading) return undefined
        if (source === undefined && (current.note?.source !== undefined || (current.note?.images?.length ?? 0) > 0 || current.draft.text.includes('atlas-image:'))) {
          this.publish({ ...this.store.getSnapshot(), status: 'source-missing', latest: null }); return undefined
        }
        this.pending = undefined
        this.generation++
        const { copyFrom: _copyFrom, ...draft } = current.draft
        this.publish({ workspace: { ...current, draft: { ...draft, id: randomUUID() as NoteId, ifVersion: null,
          ...(source === undefined ? {} : { copyFrom: current.draft.id }) } }, busy: true, status: 'editing', latest: null })
        return await this.commit()
      } catch (_error: unknown) {
        if (!this.disposed) this.publish({ ...this.store.getSnapshot(), status: 'failed' })
        return undefined
      }
    })
  }

  /** 显式采用权威冲突版本；不存在的来源仍保留当前草稿。 */
  useSaved(): void {
    const state = this.store.getSnapshot()
    if (this.disposed || state.busy || state.workspace?.uploading || state.status !== 'conflict' || state.latest === null) return
    this.pending = undefined; this.generation++
    this.publish({ workspace: newMaterialWorkspace(state.latest), busy: false, status: 'editing', latest: null })
  }

  private clear(): void {
    this.pending = undefined; this.generation++
    this.publish({ workspace: null, busy: false, status: 'editing', latest: null })
  }

  /** 用户显式放弃草稿；上传或写入期间保留工作区。 */
  discard(): void {
    const state = this.store.getSnapshot()
    if (!this.disposed && !state.busy && !state.workspace?.uploading) this.clear()
  }

  /** 停止发布并等待在途保存，不自动提交手动草稿。
   * @returns 在途操作完成后的信号。
   */
  async dispose(): Promise<void> { this.disposed = true; await this.work }
}
