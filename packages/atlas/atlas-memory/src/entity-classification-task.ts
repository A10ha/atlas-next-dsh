/** 一次完整范围分类任务，有限并发、真实中断与有据类型自动应用。 @module */
import type { EntityClassificationControl, EntityClassificationRequest, EntityClassificationStart,
  EntityClassificationStatus, EntityClassificationSuggestion, MemoryResult, MemoryScope } from './types.ts'

interface Operations {
  targets(scope: MemoryScope): Omit<EntityClassificationRequest, 'provider'>[]
  classify(request: EntityClassificationRequest, signal: AbortSignal): Promise<MemoryResult<EntityClassificationSuggestion | null>>
  apply(value: EntityClassificationSuggestion, signal: AbortSignal): Promise<MemoryResult<boolean>>
  changed(): void
}

/** 页面卸载不终止任务；暂停和停止等待在途请求及写入结束。 */
export class EntityClassificationTask {
  private value: EntityClassificationStatus | null = null
  private readonly pending = new Map<EntityClassificationRequest['id'], EntityClassificationRequest>()
  private controller: AbortController | undefined
  private task: Promise<void> | undefined
  private closed = false
  /** @param concurrency 部署允许的最大并发模型请求数。 @param operations 权威读取、模型与版本化写入。 */
  constructor(private readonly concurrency: number, private readonly operations: Operations) {}

  /** 开始完整范围；活动任务必须先停止，重复身份不会创建第二次运行。
   * @param request 用户选择的范围、路由及稳定身份。
   * @returns 当前任务或冲突。
   */
  start(request: EntityClassificationStart): MemoryResult<EntityClassificationStatus> {
    if (this.closed) return { ok: false, code: 'cancelled' }
    if (this.value?.id === request.id) return JSON.stringify([this.value.scope, this.value.provider]) ===
      JSON.stringify([request.scope, request.provider]) ? { ok: true, value: structuredClone(this.value) } : { ok: false, code: 'conflict' }
    if (this.task || this.value?.state === 'paused') return { ok: false, code: 'conflict' }
    this.pending.clear()
    for (const target of this.operations.targets(request.scope)) this.pending.set(target.id, { ...target, provider: request.provider })
    const now = Date.now()
    this.value = { ...structuredClone(request), revision: 0, state: 'running', total: this.pending.size, done: 0, applied: 0, skipped: 0,
      failed: 0, inFlight: 0, startedAt: now, updatedAt: now, error: null }
    this.launch()
    return { ok: true, value: structuredClone(this.value) }
  }
  /** 不启动模型或重新扫描目录。
   * @returns 最近任务的独立副本，尚未开始时为空。
   */
  status(): EntityClassificationStatus | null { return structuredClone(this.value) }
  private changed(): void {
    if (this.value) { this.value.updatedAt = Date.now(); this.value.revision++ }
    this.operations.changed()
  }
  private launch(): void {
    const controller = new AbortController(); this.controller = controller
    const task = Promise.resolve().then(() => this.run(controller)).finally(() => {
      if (this.value) {
        this.value.inFlight = 0
        this.value.state = this.value.state === 'stopping' ? 'stopped' : this.value.state === 'pausing' ? 'paused' :
          this.value.failed > 0 ? 'failed' : 'completed'
      }
      this.task = undefined; this.controller = undefined; this.changed()
    })
    this.task = task; this.changed()
  }
  private async run(controller: AbortController): Promise<void> {
    const queue = [...this.pending.values()]
    const cancelled = (): boolean => controller.signal.aborted
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (!cancelled()) {
        const target = queue[cursor++]
        if (!target || !this.value) return
        this.value.inFlight++; this.changed()
        try {
          let result = await this.operations.classify(target, controller.signal)
          if (cancelled()) return
          if (result.ok && result.value) {
            const applied = await this.operations.apply(result.value, controller.signal)
            if (applied.ok) { this.value.applied++; this.pending.delete(target.id) }
            else {
              if (cancelled() && applied.code === 'cancelled') return
              result = applied
            }
          } else if (result.ok) { this.value.skipped++; this.pending.delete(target.id) }
          if (!result.ok) { this.value.failed++; this.value.error = result.code }
          this.value.done++
        } catch (_error) {
          if (!cancelled()) { this.value.failed++; this.value.done++; this.value.error = 'preparation-failed' }
        } finally { this.value.inFlight--; this.changed() }
      }
    }
    await Promise.all(Array.from({ length: Math.min(this.concurrency, queue.length) }, worker))
  }
  /** 暂停取消在途推理，继续只处理剩余及失败项；停止保留已提交分类。
   * @param request 用户观察到的确切任务与动作。
   * @returns 请求和写入均已停止后的状态，恢复则立即返回运行状态。
   */
  async control(request: EntityClassificationControl): Promise<MemoryResult<EntityClassificationStatus>> {
    if (!this.value || this.value.id !== request.id) return { ok: false, code: 'not-found' }
    const value = this.value
    if (this.closed) return { ok: false, code: 'cancelled' }
    if (request.action === 'resume') {
      if (this.task) return { ok: false, code: 'conflict' }
      if (this.value.state !== 'paused' && this.value.state !== 'failed') return { ok: false, code: 'conflict' }
      this.value.done -= this.value.failed; this.value.failed = 0; this.value.error = null; this.value.state = 'running'
      this.launch()
    } else if (this.task) {
      if (this.value.state !== 'stopping') this.value.state = request.action === 'stop' ? 'stopping' : 'pausing'
      this.controller?.abort(); this.changed(); await this.task
    } else if (request.action === 'stop' && (this.value.state === 'paused' || this.value.state === 'failed')) {
      this.value.state = 'stopped'; this.changed()
    }
    return { ok: true, value: structuredClone(value) }
  }
  /** 拒绝新任务，取消并等待全部模型请求和分类写入结束。 @returns 当前任务完全释放后完成。 */
  async close(): Promise<void> {
    this.closed = true
    if (this.task && this.value) { this.value.state = 'stopping'; this.controller?.abort(); await this.task }
  }
}
