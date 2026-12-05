/** 后台学习的运行读回，不保存或推断来源许可。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { LearningStatus } from '@deepseek-ai/dsh-atlas-learning/types'
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'

/** 未读及连接失败不等同于空闲或零任务。 */
export interface LearningView {
  status: LearningStatus | null
  reading: boolean
  busy: boolean
  error: 'read' | 'operation' | null
}
/** 原生失效流驱动读取，取消与重试保留明确结果。 */
export class LearningController {
  /** 插件注册持有的稳定可观察源。 */
  readonly store = createSnapshotStore<LearningView>({ status: null, reading: false, busy: false, error: null })
  private ticket = 0
  private operation = 0
  private disposed = false
  constructor(private readonly remote: Pick<ClientRemote['atlasLearning'], 'status' | 'retry' | 'cancel'>) {}
  private current(operation: number): boolean { return !this.disposed && this.operation === operation }

  /** 读取当前进程状态，保留未确认操作的错误。
   * @param clearError 用户明确刷新时清除旧错误。
   * @returns 本次读回处理结束。
   */
  async read(clearError = false): Promise<void> {
    if (this.disposed) return
    const ticket = ++this.ticket
    this.store.set({ ...this.store.getSnapshot(), reading: true,
      error: clearError ? null : this.store.getSnapshot().error })
    try {
      const result = await this.remote.status()
      if (ticket !== this.ticket) return
      this.store.set({ ...this.store.getSnapshot(), reading: false,
        ...(result.ok ? { status: result.value, error: this.store.getSnapshot().error === 'operation' ? 'operation' : null } :
          { error: 'read' }) })
    } catch (_error) {
      if (ticket === this.ticket) this.store.set({ ...this.store.getSnapshot(), reading: false, error: 'read' })
    }
  }

  /** 仅请求当前运行取消，不把响应丢失当成已取消。 @returns 取消请求处理结束。 */
  async cancel(): Promise<void> {
    if (this.disposed || this.store.getSnapshot().busy) return
    const operation = ++this.operation
    this.store.set({ ...this.store.getSnapshot(), busy: true, error: null })
    try {
      const result = await this.remote.cancel()
      if (!this.current(operation)) return
      if (result.ok) this.ticket++
      this.store.set({ ...this.store.getSnapshot(), busy: false,
        ...(result.ok ? { status: result.value, reading: false } : { error: 'operation' }) })
    } catch (_error) {
      if (this.current(operation)) this.store.set({ ...this.store.getSnapshot(), busy: false, error: 'operation' })
    }
  }

  /** 重试确切失败批次；Host 重新核对权限与来源。
   * @param id 用户观察到的批次。
   * @returns 请求及随后的状态读回结束。
   */
  async retry(id: AtlasLearningBatchId): Promise<void> {
    if (this.disposed || this.store.getSnapshot().busy) return
    const operation = ++this.operation
    this.store.set({ ...this.store.getSnapshot(), busy: true, error: null })
    try {
      const result = await this.remote.retry({ id })
      if (!this.current(operation)) return
      this.store.set({ ...this.store.getSnapshot(), busy: false,
        error: result.ok && result.value ? null : 'operation' })
      await this.read()
    } catch (_error) {
      if (this.current(operation)) this.store.set({ ...this.store.getSnapshot(), busy: false, error: 'operation' })
    }
  }

  /** 标明失效通道不可用并忽略先前读回。 */
  unavailable(): void {
    if (this.disposed) return
    this.ticket++
    this.store.set({ ...this.store.getSnapshot(), reading: false, error: 'read' })
  }
  /** 结束生命周期；迟到请求不发布状态。 */
  dispose(): void { this.disposed = true; this.ticket++; this.operation++ }
}
