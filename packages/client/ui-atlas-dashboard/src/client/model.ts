/** 一个状态流拥有当前快照；断连、晚到与卸载不能恢复旧成功。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { DashboardSnapshot, ModelProbeResult } from '@deepseek-ai/dsh-atlas-dashboard/types'
/** 当前所选路由的检查结果；切换路由立即撤下旧结果。 */
export interface ModelCheck { provider: string; model: string; result: ModelProbeResult | 'check-unavailable'; checkedAt: number }

/** 旧快照只供记录时间，未核实时不得显示其成功和计数。 */
export interface DashboardView { snapshot: DashboardSnapshot | null; verified: boolean; reading: boolean; reconnecting?: boolean; since?: Partial<Record<keyof DashboardSnapshot | 'jobs', number>> }
/** 框架订阅的对象层缓存，不轮询或启动业务任务。 */
export class DashboardModel {
  /** 同一插件实例内共享的状态观察源。 */
  readonly store = createSnapshotStore<DashboardView>({ snapshot: null, verified: false, reading: true })
  private generation = 0
  private ticket = 0
  private closed = false
  constructor(private readonly remote: Pick<ClientRemote['atlasDashboard'], 'snapshot'>) {}
  /** 接收当前状态流；同一连接中不允许旧修订回退。
   * @param snapshot 当前 Host 快照。
   */
  receive(snapshot: DashboardSnapshot): void {
    if (this.closed) return
    const state = this.store.getSnapshot()
    if (state.verified && state.snapshot !== null && snapshot.revision < state.snapshot.revision) return
    const previous = state.snapshot?.memory.available ? state.snapshot.memory.value.classification : null
    const classification = snapshot.memory.available ? snapshot.memory.value.classification : null
    if (state.verified && previous !== null && classification !== null && previous.id === classification.id &&
      classification.revision < previous.revision) return
    this.ticket++
    const since = { ...state.since }
    for (const key of ['memory', 'learning', 'decision', 'mcp', 'bots', 'backup'] as const) {
      if (!state.verified || JSON.stringify(state.snapshot?.[key]) !== JSON.stringify(snapshot[key])) since[key] = snapshot.observedAt
    }
    const jobs = (s: DashboardSnapshot) => [s.sessions, s.memory.available && s.memory.value.preparation?.state === 'running',
      s.memory.available && s.memory.value.classification !== null && [s.memory.value.classification.id,
        s.memory.value.classification.state, s.memory.value.classification.total, s.memory.value.classification.done,
        s.memory.value.classification.applied, s.memory.value.classification.skipped, s.memory.value.classification.failed,
        s.memory.value.classification.inFlight],
      s.learning, s.backup.available && s.backup.value.busy]
    if (!state.verified || state.snapshot === null || JSON.stringify(jobs(snapshot)) !== JSON.stringify(jobs(state.snapshot))) {
      since.jobs = snapshot.observedAt
    }
    this.store.set({ snapshot, verified: true, reading: false, reconnecting: false, since })
  }
  /** 撤下未核实的成功和计数，不取消任何业务操作。
   * @param reconnecting 状态流正在重连时保留唯一提示并等待新快照。
   */
  unavailable(reconnecting = false): void {
    if (this.closed) return
    this.generation++; this.ticket++
    this.store.set({ ...this.store.getSnapshot(), verified: false, reading: false, reconnecting })
  }
  /** 订阅中断后自动读取当前摘要。
   * @returns 已发布权威读回或未知状态。
   */
  async read(): Promise<void> {
    if (this.closed || this.store.getSnapshot().reconnecting) return
    const generation = this.generation, ticket = ++this.ticket
    this.store.set({ ...this.store.getSnapshot(), reading: true })
    try {
      const result = await this.remote.snapshot()
      if (generation !== this.generation || ticket !== this.ticket) return
      if (result.ok) this.receive(result.value)
      else this.unavailable()
    } catch (_error) {
      if (generation === this.generation && ticket === this.ticket) this.unavailable()
    }
  }
  /** 订阅拥有者释放后禁止异步发布。 */
  dispose(): void { this.closed = true; this.generation++; this.ticket++ }
}
