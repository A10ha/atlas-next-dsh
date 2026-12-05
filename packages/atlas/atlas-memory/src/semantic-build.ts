/** 用户显式开始的单范围向量准备，进度与取消由同一生命周期拥有。 @module */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { isActiveMemory } from './entry-state.ts'
import { sameMemoryScope } from './governance.ts'
import type { MemoryEmbeddings } from './embeddings.ts'
import type { MemoryEntry, MemoryResult, MemoryScope } from './types.ts'
import type { AtlasEmbeddingIndexId, MemoryEmbeddingBuildStatus, MemoryEmbeddingIndexRequest } from './embedding-index-types.ts'

/** Host 只提供确切范围和当前许可，观察者自行处理通知失败。 */
export interface MemorySemanticBuildOptions {
  /** 读取当前范围内的记录，不读取其他范围。
   * @param scope 用户明确选择的准确范围。
   * @returns 当前权威记录快照。
   */
  current(scope: MemoryScope): readonly MemoryEntry[]
  /** 同步核对当前 owner、配置及读取许可。
   * @param scope 当前任务范围。
   * @returns 是否仍允许准备。
   */
  permitted(scope: MemoryScope): boolean
  /** 通知进度或终态，不等待外部监听器。 */
  changed(): void
}

/** 一个实例最多运行一个显式任务，不在启动服务或读取状态时自动构建。 */
export class MemorySemanticBuild {
  private value: MemoryEmbeddingBuildStatus | null = null
  private configuration = ''
  private cohort = new Map<MemoryEntry['id'], string>()
  private controller: AbortController | undefined
  private task: Promise<void> | undefined
  private readonly tasks = new Set<Promise<void>>()
  private closed = false
  /** 保存共享向量运行器与 Host 的当前读取能力。
   * @param runtime 与前台查询共享缓存及请求上限的运行器。
   * @param options 当前范围、许可与进度通知。
   */
  constructor(private readonly runtime: MemoryEmbeddings, private readonly options: MemorySemanticBuildOptions) {}

  private entries(scope: MemoryScope): MemoryEntry[] {
    return this.options.current(scope).filter(entry => sameMemoryScope(entry.scope, scope) && isActiveMemory(entry))
  }
  private progress(value: MemoryEmbeddingBuildStatus, entries: readonly MemoryEntry[]): void {
    const coverage = this.runtime.coverage(entries)
    value.total = coverage.total; value.prepared = coverage.covered
    value.remaining = coverage.total - coverage.covered; value.updatedAt = Date.now()
  }
  private finish(state: MemoryEmbeddingBuildStatus['state'], error: MemoryEmbeddingBuildStatus['error']): void {
    if (this.value === null || this.value.state !== 'running') return
    this.value.state = state; this.value.error = error; this.value.updatedAt = Date.now()
    this.controller?.abort(); this.options.changed()
  }
  /** 开始确切范围；同一运行任务重试读回，不同范围必须先取消。
   * @param request 范围与观察到的配置修订。
   * @returns 立即可读的任务状态或许可、版本冲突。
   */
  start(request: MemoryEmbeddingIndexRequest): MemoryResult<MemoryEmbeddingBuildStatus> {
    if (this.closed) return { ok: false, code: 'cancelled' }
    this.reconcile()
    const configuration = this.runtime.status()
    if (configuration.revision !== request.ifSettingsRevision) return { ok: false, code: 'conflict' }
    if (!configuration.value.enabled) return { ok: false, code: 'policy-changed' }
    if (!this.options.permitted(request.scope)) return { ok: false, code: 'permission-denied' }
    if (this.value?.state === 'running') return sameMemoryScope(this.value.scope, request.scope)
      ? { ok: true, value: structuredClone(this.value) } : { ok: false, code: 'conflict' }
    const entries = this.entries(request.scope); const now = Date.now()
    this.value = { id: brandString<AtlasEmbeddingIndexId>(randomUUID()), scope: structuredClone(request.scope),
      settingsRevision: configuration.revision, state: 'running', total: entries.length, prepared: 0,
      remaining: entries.length, failedCount: 0, startedAt: now, updatedAt: now, error: null }
    this.configuration = JSON.stringify(configuration.value)
    this.cohort = new Map(entries.map(entry => [entry.id, this.runtime.representation(entry)]))
    this.progress(this.value, entries)
    if (this.value.remaining === 0) { this.finish('completed', null); return { ok: true, value: structuredClone(this.value) } }
    else {
      const controller = new AbortController(); this.controller = controller
      const task = Promise.resolve().then(() => this.run(controller)).finally(() => {
        this.tasks.delete(task)
        if (this.task === task) { this.task = undefined; this.controller = undefined }
      })
      this.task = task; this.tasks.add(task)
    }
    this.options.changed()
    return { ok: true, value: structuredClone(this.value) }
  }
  /** 返回当前任务的独立副本，读取不启动网络请求。
   * @returns 尚未开始时为空，否则为最近进度或终态。
   */
  status(): MemoryEmbeddingBuildStatus | null { this.reconcile(); return structuredClone(this.value) }
  /** 在每次已提交状态或配置变化后同步停止失效任务，取消正在等待的 HTTP。
   */
  reconcile(): void {
    if (this.value?.state !== 'running') return
    const configuration = this.runtime.status()
    if (configuration.revision !== this.value.settingsRevision || JSON.stringify(configuration.value) !== this.configuration) {
      this.finish('interrupted', 'configuration-changed'); return
    }
    if (!this.options.permitted(this.value.scope)) { this.finish('interrupted', 'permission-denied'); return }
    const entries = this.entries(this.value.scope)
    if (entries.length !== this.cohort.size || entries.some(entry => this.cohort.get(entry.id) !== this.runtime.representation(entry))) {
      this.progress(this.value, entries); this.finish('interrupted', 'memory-changed')
    }
  }
  /** 取消当前确切任务；终态重试保持原状态。
   * @param request 当前任务身份。
   * @returns 已取消或已结束的任务，身份不匹配时拒绝。
   */
  cancel(request: { id: AtlasEmbeddingIndexId }): MemoryResult<MemoryEmbeddingBuildStatus> {
    if (this.value === null || this.value.id !== request.id) return { ok: false, code: 'not-found' }
    this.finish('cancelled', 'cancelled')
    return { ok: true, value: structuredClone(this.value) }
  }
  private interrupted(controller: AbortController): boolean {
    return controller.signal.aborted || this.controller !== controller
  }
  private async run(controller: AbortController): Promise<void> {
    try {
      while (!this.interrupted(controller) && this.value?.state === 'running') {
        this.reconcile()
        if (this.interrupted(controller)) return
        const entries = this.entries(this.value.scope)
        const previous = this.runtime.coverage(entries).covered
        await this.runtime.prepare(entries, controller.signal)
        this.reconcile()
        if (this.interrupted(controller)) return
        this.progress(this.value, this.entries(this.value.scope))
        if (this.value.remaining === 0) { this.finish('completed', null); return }
        if (this.value.prepared <= previous) {
          this.value.failedCount = Math.min(this.runtime.batchSize, this.value.remaining)
          this.finish('failed', this.runtime.status().error ?? 'no-progress'); return
        }
        this.options.changed()
      }
    } catch (_error) { if (this.controller === controller) this.finish('failed', 'no-progress') }
  }
  /** 停止新任务，取消在途准备并等待结束，不关闭共享运行器。
   * @returns 此实例不再持有异步准备时完成。
   */
  async close(): Promise<void> {
    this.closed = true; this.finish('interrupted', 'cancelled'); await Promise.allSettled([...this.tasks])
  }
}
