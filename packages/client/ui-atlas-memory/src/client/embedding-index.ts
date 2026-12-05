/** 显式向量准备独立于知识编辑，主界面任务不随偏好范围切换丢失。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { AtlasEmbeddingIndexId, MemoryEmbeddingBuildStatus, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryLocaleKey } from './locales.ts'
import { sameEntityScope } from './entity-ui.ts'

/** 当前选择范围只显示同一配置下的已核实进度。 */
export interface EmbeddingIndexView {
  scope: MemoryScope
  settingsRevision: number | null
  status: MemoryEmbeddingBuildStatus | null
  otherScope: MemoryScope | null
  reading: boolean
  working: boolean
  error: MemoryLocaleKey | null
}

/** 独立于偏好页范围保留任务身份，以免重复提示。 */
export interface EmbeddingActivityView {
  status: MemoryEmbeddingBuildStatus | null
  notice: { id: AtlasEmbeddingIndexId; state: Exclude<MemoryEmbeddingBuildStatus['state'], 'running'> } | null
}

/** 小状态流驱动进度，不轮询或重读完整知识目录。 */
export class EmbeddingIndexController {
  /** 偏好页订阅的稳定状态源。 */
  readonly store = createSnapshotStore<EmbeddingIndexView>({ scope: { kind: 'personal' }, settingsRevision: null,
    status: null, otherScope: null, reading: false, working: false, error: null })
  /** 一次性结果提示复用偏好页的任务流。 */
  readonly activity = createSnapshotStore<EmbeddingActivityView>({ status: null, notice: null })
  private notified: AtlasEmbeddingIndexId | null = null
  private generation = 0
  private observed = 0
  private reading = 0
  private disposed = false
  constructor(private readonly remote: Pick<ClientRemote['atlasMemory'],
    'startEmbeddingIndex' | 'embeddingIndexStatus' | 'cancelEmbeddingIndex'>) {}

  /** 清除偏好页旧配置进度并核实全局任务；保存新配置不会自动启动发送。
   * @param revision 已读配置代次，null 表示尚未核实。
   * @returns 配置代次是否改变。
   */
  setSettingsRevision(revision: number | null): boolean {
    if (this.disposed || this.store.getSnapshot().settingsRevision === revision) return false
    this.generation++; this.reading++
    this.store.set({ ...this.store.getSnapshot(), settingsRevision: revision,
      status: null, otherScope: null, reading: false, working: false, error: null })
    const activity = this.activity.getSnapshot()
    if (activity.status !== null && activity.status.settingsRevision !== revision) {
      this.activity.set({ ...activity, status: activity.status.state === 'running' ? activity.status : null,
        notice: null })
    }
    return true
  }

  /** 选择范围不取消已发起的后台任务，也不把其他范围的数量显示在当前范围。
   * @param scope 用户明确选择的范围。
   */
  selectScope(scope: MemoryScope): void {
    if (this.disposed || sameEntityScope(scope, this.store.getSnapshot().scope)) return
    this.generation++; this.reading++
    this.store.set({ ...this.store.getSnapshot(), scope, status: null, otherScope: null, reading: false, working: false, error: null })
  }

  /** 消费服务当前状态；传输失败不能伪造任务已经停止。
   * @param status 当前服务任务或明确的无任务状态。
   */
  receive(status: MemoryEmbeddingBuildStatus | null): void {
    if (this.disposed) return
    this.observed++; this.reading++
    this.receiveActivity(status)
    this.replace(status)
  }

  /** 重新核实状态，不启动外部向量请求。
   * @param clearError 用户明确刷新时清除旧操作错误。
   * @returns 权威读回或读取失败发布后结束。
   */
  async read(clearError = false): Promise<void> {
    if (this.disposed) return
    const generation = this.generation; const ticket = ++this.reading
    this.store.set({ ...this.store.getSnapshot(), reading: true,
      error: clearError ? null : this.store.getSnapshot().error })
    try {
      const result = await this.remote.embeddingIndexStatus()
      if (!this.current(generation) || ticket !== this.reading) return
      if (!result.ok) { this.fail('semantic.readFailed'); return }
      this.receive(result.value)
    } catch (_error) { if (this.current(generation) && ticket === this.reading) this.fail('semantic.readFailed') }
  }

  /** 只为已观察配置和所选范围显式准备缺失向量。
   * @returns 已处理请求；未确认结果保留明确错误。
   */
  async start(): Promise<void> {
    const current = this.store.getSnapshot()
    const { scope, settingsRevision } = current
    if (this.disposed || current.working || settingsRevision === null) return
    await this.run(() => this.remote.startEmbeddingIndex({ scope, ifSettingsRevision: settingsRevision }), true)
  }

  /** 取消确切任务，已准备缓存由 Host 保留。
   * @param id 用户已观察到的当前任务身份。
   * @returns 取消响应处理结束。
   */
  async cancel(id: AtlasEmbeddingIndexId): Promise<void> {
    if (this.disposed || this.store.getSnapshot().working) return
    await this.run(() => this.remote.cancelEmbeddingIndex({ id }))
  }

  /** 失效流不可用时隐藏未核实进度，不自动重启任务。 */
  unavailable(): void {
    if (this.disposed) return
    this.reading++; this.observed++
    this.fail('semantic.readFailed')
  }

  /** 迟到的旧提示计时器不能关闭新任务的提示。
   * @param id 提示对应的任务。
   */
  dismissNotice(id: AtlasEmbeddingIndexId): void {
    if (this.disposed) return
    const current = this.activity.getSnapshot()
    if (current.notice?.id === id) this.activity.set({ ...current, notice: null })
  }

  /** 释放后忽略流项和所有迟到读写结果。 */
  dispose(): void { this.disposed = true; this.generation++; this.reading++ }

  private current(generation: number): boolean { return !this.disposed && generation === this.generation }
  private receiveActivity(status: MemoryEmbeddingBuildStatus | null): void {
    const revision = this.store.getSnapshot().settingsRevision
    if (status !== null && revision !== null && status.settingsRevision !== revision &&
      (status.state === 'running' || status.state === 'completed')) return
    const previous = this.activity.getSnapshot()
    this.activity.set({ status,
      notice: status?.state === 'running' ? null : previous.notice })
    if (status !== null && previous.status?.id === status.id && previous.status.state === 'running') this.announce(status)
  }
  private announce(status: MemoryEmbeddingBuildStatus): void {
    if (status.state === 'running' || this.notified === status.id) return
    this.notified = status.id
    this.activity.set({ ...this.activity.getSnapshot(), notice: { id: status.id, state: status.state } })
  }
  private replace(status: MemoryEmbeddingBuildStatus | null): void {
    const current = this.store.getSnapshot()
    const matching = status !== null && status.settingsRevision === current.settingsRevision
    const sameScope = matching && sameEntityScope(status.scope, current.scope)
    this.store.set({ ...current, reading: false, status: sameScope ? status : null,
      otherScope: matching && !sameScope && status.state === 'running' ? status.scope : null,
      error: current.error === 'semantic.readFailed' ? null : current.error })
  }
  private fail(error: MemoryLocaleKey): void {
    this.store.set({ ...this.store.getSnapshot(), status: null, otherScope: null, reading: false, error })
  }
  private async run(operation: () => ReturnType<ClientRemote['atlasMemory']['startEmbeddingIndex']>, starting = false): Promise<void> {
    const generation = this.generation; const observed = this.observed
    this.store.set({ ...this.store.getSnapshot(), working: true, error: null })
    try {
      const result = await operation()
      if (this.disposed) return
      if (result.ok && result.value.ok) {
        if (observed === this.observed) this.receive(result.value.value)
        const status = this.activity.getSnapshot().status
        if (starting && status?.id === result.value.value.id) this.announce(status)
      }
      if (!this.current(generation)) return
      if (!result.ok) this.fail('semantic.operationUnconfirmed')
      else if (!result.value.ok) this.fail(`error.${result.value.code}`)
    } catch (_error) { if (this.current(generation)) this.fail('semantic.operationUnconfirmed') }
    finally { if (this.current(generation)) this.store.set({ ...this.store.getSnapshot(), working: false }) }
  }
}
