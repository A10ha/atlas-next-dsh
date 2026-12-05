/** 分类任务的持续读回与确切身份控制，生命周期跟随插件。 @module */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { AtlasEntityClassificationId, EntityClassificationStart, EntityClassificationControl,
  EntityClassificationStatus } from '@deepseek-ai/dsh-atlas-memory/types'

/** 连接失败保留最后进度，但不将旧状态视为已核实。 */
export interface ClassificationView {
  status: EntityClassificationStatus | null
  verified: boolean
  busy: boolean
  error: 'read' | 'operation' | null
}
/** 重连只读状态；未知开始请求重试时沿用同一身份。 */
export class ClassificationController {
  /** 由插槽注册共享的任务状态。 */
  readonly store = createSnapshotStore<ClassificationView>({ status: null, verified: false, busy: false, error: null })
  private pending: EntityClassificationStart | null = null
  private disposed = false
  private generation = 0
  constructor(private readonly remote: Pick<ClientRemote['atlasMemory'],
    'entityClassificationStatus' | 'startEntityClassification' | 'controlEntityClassification'>) {}
  private current(generation: number): boolean { return !this.disposed && generation === this.generation }

  /** 接收权威状态，流重连不重新开始分类。
   * @param status Host 当前任务。
   */
  receive(status: EntityClassificationStatus | null): void {
    if (this.disposed) return
    this.generation++
    const current = this.store.getSnapshot().status
    if (status !== null && current?.id === status.id && current.revision > status.revision) return
    const confirmed = this.pending !== null && status?.id === this.pending.id
    if (confirmed) this.pending = null
    this.store.set({ ...this.store.getSnapshot(), status, verified: true,
      error: confirmed || this.store.getSnapshot().error === 'read' ? null : this.store.getSnapshot().error })
  }
  /** 读取状态，保留无法确认的开始请求身份。
   * @param clearError 用户主动核对成功后清除操作提示。
   * @returns 当前读回处理完成。
   */
  async read(clearError = false): Promise<void> {
    if (this.disposed) return
    const generation = ++this.generation
    try {
      const result = await this.remote.entityClassificationStatus()
      if (!this.current(generation)) return
      if (result.ok) {
        this.receive(result.value)
        if (clearError && this.pending === null) this.store.set({ ...this.store.getSnapshot(), error: null })
      } else this.unavailable()
    } catch (_error) { if (this.current(generation)) this.unavailable() }
  }
  /** 开始所选范围，响应丢失后沿用原请求而不重复创建。
   * @param request 用户选择的范围与模型供应商。
   * @returns 请求与状态核对完成。
   */
  async start(request: Omit<EntityClassificationStart, 'id'>): Promise<void> {
    if (this.store.getSnapshot().busy || this.disposed) return
    if (this.pending && JSON.stringify([request.scope, request.provider]) !== JSON.stringify([this.pending.scope, this.pending.provider])) {
      this.store.set({ ...this.store.getSnapshot(), error: 'operation' }); await this.read(); return
    }
    this.pending ??= { ...request, id: randomUUID() as AtlasEntityClassificationId }
    const pending = this.pending
    await this.run(() => this.remote.startEntityClassification(pending))
  }
  /** 操作用户观察到的同一任务。
   * @param request 任务身份与动作。
   * @returns 请求与状态核对完成。
   */
  async control(request: EntityClassificationControl): Promise<void> {
    if (this.store.getSnapshot().busy || this.disposed) return
    await this.run(() => this.remote.controlEntityClassification(request))
  }
  private async run(operation: () => ReturnType<ClientRemote['atlasMemory']['startEntityClassification']>): Promise<void> {
    this.generation++; this.store.set({ ...this.store.getSnapshot(), busy: true, error: null })
    try {
      const result = await operation()
      if (this.disposed) return
      if (result.ok && result.value.ok) { this.receive(result.value.value); this.pending = null }
      else { if (result.ok) this.pending = null; this.store.set({ ...this.store.getSnapshot(), error: 'operation' }) }
    } catch (_error) { if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), error: 'operation' }) }
    finally { if (!this.disposed) { this.store.set({ ...this.store.getSnapshot(), busy: false }); await this.read() } }
  }
  /** 流中断保留最后读回并禁止基于未核实状态继续操作。 */
  unavailable(): void {
    if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), verified: false, error: 'read' })
  }
  /** 释放后迟到读回不发布。 */
  dispose(): void { this.disposed = true; this.generation++ }
}
