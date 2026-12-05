/** 备份查询与通知按插件实例持有，设置关闭后操作提示仍可见。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { RecoveryStatus } from '@deepseek-ai/dsh-atlas-recovery/types'
import type { RecoveryKey } from './locales.ts'

/** 当前读取保留上次完整结果，操作失败不清空列表。 */
export interface RecoveryState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly report: RecoveryStatus | null
  readonly busy: boolean
  readonly notice: { readonly id: number; readonly key: RecoveryKey } | null
}

/** 服务结果与读取状态的唯一客户端拥有方。 */
export class RecoveryModel {
  /** 供框架绑定的稳定可观察源。 */
  readonly store = createSnapshotStore<RecoveryState>({ status: 'idle', report: null, busy: false, notice: null })
  private noticeId = 0
  private generation = 0
  private closed = false
  constructor(private readonly read: () => Promise<RemoteResult<RecoveryStatus>>) {}
  /** 刷新可见状态；过期请求和插件卸载后的结果不能发布。 @returns 读取结束。 */
  async refresh(): Promise<void> {
    if (this.isClosed()) return
    const generation = ++this.generation
    this.store.set({ ...this.store.getSnapshot(), status: 'loading' })
    try {
      const result = await this.read()
      if (!result.ok) throw result.error
      if (!this.isClosed() && generation === this.generation) this.store.set({ ...this.store.getSnapshot(), status: 'ready', report: result.value })
    } catch (_error) {
      if (!this.isClosed() && generation === this.generation) this.store.set({ ...this.store.getSnapshot(), status: 'error' })
    }
  }
  /**
   * 串行处理用户操作，并在失败后读回实际状态。
   * @param operation 真实 Remote 操作。
   * @param success 成功提示；预览等只读操作省略时不提示成功。
   * @returns 已确认的结果；失败或已有操作进行时返回 null。
   */
  async perform<T>(operation: () => Promise<RemoteResult<T>>, success?: RecoveryKey): Promise<T | null> {
    if (this.isClosed() || this.store.getSnapshot().busy) return null
    this.store.set({ ...this.store.getSnapshot(), busy: true })
    try {
      const result = await operation()
      if (!result.ok) {
        this.notify(result.error.code === 'atlas-recovery/failed' ? `error.${result.error.details.code}` : 'error.storage')
        return null
      }
      if (success !== undefined) this.notify(success)
      return result.value
    } catch (_error) { this.notify('error.storage'); return null }
    finally {
      await this.refresh()
      if (!this.isClosed()) this.store.set({ ...this.store.getSnapshot(), busy: false })
    }
  }
  private isClosed(): boolean { return this.closed }
  private notify(key: RecoveryKey): void {
    if (!this.isClosed()) this.store.set({ ...this.store.getSnapshot(), notice: { id: ++this.noticeId, key } })
  }
  /** 关闭当前操作提示。 */
  dismiss(): void { this.store.set({ ...this.store.getSnapshot(), notice: null }) }
  /** 重连后要求可见页面重新读取。 */
  invalidate(): void { if (!this.isClosed()) this.store.set({ ...this.store.getSnapshot(), status: 'idle' }) }
  /** 释放拥有方后禁止异步请求重新发布。 */
  dispose(): void { this.closed = true; this.generation++ }
}
