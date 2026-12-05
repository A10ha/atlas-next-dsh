/** 独立验证使用原生模型目录，不修改当前会话的模型。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'

/** 模型选择的读回状态。 */
export interface MemoryModelChoices {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly partial: boolean
  readonly selection?: { readonly provider: string; readonly model: string } | undefined
  readonly items: readonly { readonly provider: string; readonly model: string; readonly label: string }[]
}

/** 目录跟随插件生命周期，迟到响应不覆盖后续读取。 */
export class MemoryModels {
  /** 由注入 hooks 订阅，失败时保留上次目录。 */
  readonly store = createSnapshotStore<MemoryModelChoices>({ status: 'idle', partial: false, items: [] })
  private ticket = 0
  private disposed = false
  constructor(private readonly remote: Pick<ClientRemote['session'], 'modelCatalog'>) {}
  private current(ticket: number): boolean { return !this.disposed && ticket === this.ticket }
  /** 读取原生模型目录。 @returns 当前读取结束。 */
  async load(): Promise<void> {
    if (this.disposed) return
    const ticket = ++this.ticket
    this.store.set({ ...this.store.getSnapshot(), status: 'loading' })
    try {
      const result = await this.remote.modelCatalog()
      if (!this.current(ticket)) return
      this.store.set(result.ok ? { status: 'ready', partial: result.value.failures.length > 0, selection: result.value.default,
        items: result.value.groups.flatMap(group => group.models.map(model => ({ provider: group.id, model: model.id, label: `${group.name} / ${model.name}` }))) } :
        { ...this.store.getSnapshot(), status: 'error' })
    } catch (_error) {
      if (this.current(ticket)) this.store.set({ ...this.store.getSnapshot(), status: 'error' })
    }
  }
  /** 释放后忽略迟到结果。 */
  dispose(): void { this.disposed = true; this.ticket++ }
}
