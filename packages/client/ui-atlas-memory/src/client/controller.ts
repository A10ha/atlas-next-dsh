/** 工作台对象持有一份权威读回，断线或冲突不会伪造保存成功。 @module */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemorySnapshot, MemoryResult, MemoryGraphQuery, MemoryGraphSnapshot, MemoryReviewRequest, AtlasMemoryProposalId, AtlasMemoryId, AtlasPreparationId, MemoryEntityPage, MemoryEntityQuery, MemoryRetrievalStatus, MemoryEntitySelection } from '@deepseek-ai/dsh-atlas-memory/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { MethodWorkspace } from './method-draft.ts'
import type { MemoryLocaleKey } from './locales.ts'

/** 所有工作台入口共享同一库读回。 */
export interface MemoryView { catalog: MemorySnapshot | null
  methodPreparation?: { id: AtlasMemoryId; preparationId: AtlasPreparationId } | undefined
  classificationNavigation?: number | undefined
  graphQuery: MemoryGraphQuery
  graph: MemoryGraphSnapshot | null
  graphLoading: boolean
  entityQuery?: MemoryEntityQuery | undefined
  entityPage?: MemoryEntityPage | undefined
  entitiesLoading?: boolean | undefined
  retrieval?: MemoryRetrievalStatus | undefined
  retrievalLoading?: boolean | undefined
  retrievalFailed?: boolean | undefined
  loading: boolean
  busy: boolean
  error: MemoryLocaleKey | null
  saved: boolean
  failureNotice?: MemoryLocaleKey | undefined
  methodWorkspace?: MethodWorkspace | undefined
  materialEditing?: boolean | undefined
  reviewWorkspace?: { id: AtlasMemoryProposalId
    draft: NonNullable<MemoryReviewRequest['revision']> | null
    entitySelections?: MemoryEntitySelection[] | undefined
    linkSelections?: number[] | undefined } | undefined }
/** 生命周期跟随插件；未完成的旧读回不能覆盖较新操作。 */
export class MemoryController implements HostObservable<MemoryView> {
  private state: MemoryView = { catalog: null, graphQuery: { scope: { kind: 'personal' }, includeCandidates: false }, graph: null, graphLoading: false, loading: false, busy: false, error: null, saved: false }
  private readonly listeners = new Set<() => void>()
  private generation = 0
  private disposed = false
  private graphGeneration = 0
  private entityGeneration = 0
  private retrievalGeneration = 0
  private invalidated = false
  constructor(private readonly remote: Pick<ClientRemote['atlasMemory'], 'catalog' | 'graph' | 'queryEntities' | 'retrievalStatus' | 'rebuildIndex'>) {}
  getSnapshot = (): MemoryView => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  /** 保留素材编辑时的页面布局，切换侧栏后仍能继续编辑。
   * @param editing 是否有打开的素材工作区。
   */
  setMaterialEditing(editing: boolean): void {
    if ((this.state.materialEditing ?? false) !== editing) this.publish({ ...this.state, materialEditing: editing })
  }
  /** 请求实体分类页，当前编辑面板自行保护未保存草稿。 */
  openClassification(): void {
    this.publish({ ...this.state, classificationNavigation: (this.state.classificationNavigation ?? 0) + 1 })
  }
  /** 读取当前完整库；较旧响应不会覆盖新请求。
  * @param preserveError 后台失效读取保留未确认操作的错误。
  * @returns 本次读回或明确错误发布后完成。
  */
  async refresh(preserveError = false): Promise<void> {
    if (this.disposed) return
    const generation = ++this.generation
    const retainedError = preserveError ? this.state.error : null
    this.graphGeneration++
    this.entityGeneration++
    this.publish({ ...this.state, loading: true, graph: null, entityPage: undefined, error: retainedError })
    try {
      const result = await this.remote.catalog()
      if (generation !== this.generation) return
      this.publish(result.ok ? { ...this.state,
        catalog: result.value,
        loading: false } : { ...this.state,
        loading: false,
        error: 'error.generic' })
      if (result.ok) {
        const { entityId, ...filters } = this.state.graphQuery
        const graphQuery = entityId !== undefined && !result.value.entities.some(entity => entity.id === entityId && !entity.removed) ?
          filters : this.state.graphQuery
        await Promise.all([
          this.loadGraph(graphQuery),
          this.loadEntities(this.state.entityQuery ?? { scope: graphQuery.scope, offset: 0, limit: 20 }),
          this.readRetrieval(),
        ])
      }
    } catch (_error) {
      // 连接失败的结果未知，保留最后读回并提供重试。
      if (generation === this.generation) this.publish({ ...this.state, loading: false, error: 'error.generic' })
    }
  }
  /** 合并后台失效通知，在显式写入结束后读回当前库。 @returns 需要时完成权威读取。 */
  async invalidate(): Promise<void> {
    if (this.disposed) return
    if (this.state.busy) { this.invalidated = true; return }
    await this.refresh(true)
  }
  /** 失效流中断时保留已读内容并标明需要核对。 */
  unavailable(): void {
    if (this.disposed) return
    this.generation++; this.graphGeneration++; this.entityGeneration++; this.retrievalGeneration++
    this.publish({ ...this.state, loading: false, graph: null, graphLoading: false, entityPage: undefined,
      entitiesLoading: false, retrievalLoading: false, retrievalFailed: true, error: 'error.generic' })
  }
  /** 切换范围时立即丢弃旧证据，迟到响应不能复活先前的图。
   * @param query 一个明确范围的只读查询。
   * @returns 当前查询完成后结束。
   */
  async loadGraph(query: MemoryGraphQuery): Promise<void> {
    const ticket = ++this.graphGeneration
    this.publish({ ...this.state, graphQuery: query, graph: null, graphLoading: true })
    try {
      const result = await this.remote.graph(query)
      if (ticket !== this.graphGeneration || this.disposed) return
      this.publish({ ...this.state, graphLoading: false,
        graph: result.ok && result.value.ok ? result.value.value : null,
        error: result.ok && result.value.ok ? this.state.error : 'error.generic' })
    } catch (_error) {
      // 断线后不展示无法核实有效性的旧来源。
      if (ticket === this.graphGeneration) this.publish({ ...this.state, graphLoading: false, error: 'error.generic' })
    }
  }
  /** 在服务端完整集合中筛选并分页，旧查询不能覆盖新范围。
   * @param query 用户提交的范围、类型及页位置。
   * @returns 本次查询处理完成。
   */
  async loadEntities(query: MemoryEntityQuery): Promise<void> {
    const ticket = ++this.entityGeneration
    this.publish({ ...this.state, entityQuery: query, entityPage: undefined, entitiesLoading: true })
    try {
      const result = await this.remote.queryEntities(query)
      if (this.disposed || ticket !== this.entityGeneration) return
      this.publish({ ...this.state, entitiesLoading: false,
        entityPage: result.ok && result.value.ok ? result.value.value : undefined,
        error: result.ok && result.value.ok ? this.state.error : 'error.generic' })
    } catch (_error) {
      if (!this.disposed && ticket === this.entityGeneration) this.publish({ ...this.state, entitiesLoading: false, error: 'error.generic' })
    }
  }
  /** 读取或显式重建本地索引，不调用模型。
   * @param rebuild 是否执行用户明确请求的本地重建。
   * @returns 索引状态处理完成。
   */
  async readRetrieval(rebuild = false): Promise<void> {
    const ticket = ++this.retrievalGeneration
    this.publish({ ...this.state, retrievalLoading: true })
    try {
      const result = await (rebuild ? this.remote.rebuildIndex() : this.remote.retrievalStatus())
      if (this.disposed || ticket !== this.retrievalGeneration) return
      this.publish({ ...this.state, retrievalLoading: false, retrievalFailed: !result.ok,
        ...(result.ok ? { retrieval: result.value } : {}) })
    } catch (_error) {
      if (!this.disposed && ticket === this.retrievalGeneration) this.publish({ ...this.state,
        retrievalLoading: false, retrievalFailed: true })
    }
  }
  /** 提交显式用户操作；传输结果未知时只显示重试错误。
  * @param operation - 一次远程领域操作。
  * @returns 仅在 Host 确认写入成功时为 true；正常取消返回 false，不报告写入失败。
  */
  async run<T>(operation: () => Promise<{ ok: true; value: MemoryResult<T> } | { ok: false }>): Promise<boolean> {
    if (this.state.busy || this.disposed) return false
    this.generation++
    this.graphGeneration++
    this.entityGeneration++
    this.publish({ ...this.state, graph: null, entityPage: undefined, busy: true, error: null, saved: false, failureNotice: undefined })
    let success = false
    let cancelled = false
    try {
      const result = await operation()
      if (!result.ok) this.publish({ ...this.state, error: 'error.generic' })
      else if (!result.value.ok) {
        cancelled = result.value.code === 'cancelled'
        if (!cancelled) this.publish({ ...this.state, error: `error.${result.value.code}` })
      }
      else success = true
    } catch (_error) {
      // 不能把传输失败当作确定的写入失败或成功。
      this.publish({ ...this.state, error: 'error.generic' })
    }
    this.publish({ ...this.state, busy: false, saved: success,
      failureNotice: success || cancelled ? undefined : this.state.error ?? 'error.generic' })
    if (success || this.invalidated) {
      this.invalidated = false
      await this.refresh(!success)
    }
    return success
  }
  /** 读回未能核对一次传输结果未知的写入时保留错误。
   */
  reportUnconfirmed(): void { this.publish({ ...this.state, error: 'error.generic', saved: false }) }
  /** 已按稳定身份核实写入后清除未知结果反馈。 */
  confirmReadback(): void { this.publish({ ...this.state, error: null, saved: true, failureNotice: undefined }) }
  /** 保留方法工作区；只有明确关闭或插件释放才丢弃。
   * @param value 当前草稿，undefined 表示明确关闭。
   */
  setMethodWorkspace(value: MethodWorkspace | undefined): void { this.publish({ ...this.state, methodWorkspace: value }) }
  /** 保留已提交配置请求的身份，主面板卸载不取消 Host 任务。
   * @param value 正在等待的请求；完成后清除。
   */
  setMethodPreparation(value: MemoryView['methodPreparation']): void { this.publish({ ...this.state, methodPreparation: value }) }
  /** 保留提案选择及未提交修改；不复制权威提案或来源。
   * @param value 审阅工作区，undefined 表示明确关闭。
   */
  setReviewWorkspace(value: MemoryView['reviewWorkspace']): void { this.publish({ ...this.state, reviewWorkspace: value }) }
  /** 结束对象生命周期并忽略晚到的远程结果。 */
  dispose(): void { this.disposed = true; this.generation++; this.graphGeneration++; this.entityGeneration++
    this.retrievalGeneration++; this.listeners.clear() }
  /** 关闭全局保存反馈。 */
  dismissSaved(): void { this.publish({ ...this.state, saved: false, failureNotice: undefined }) }
  /** 来源无法打开时保留详情及已保存的引文。 */
  reportSourceUnavailable(): void { this.publish({ ...this.state, saved: false, failureNotice: 'source.openFailed' }) }
  private publish(value: MemoryView): void { if (this.disposed) return
    this.state = value
    for (const listener of this.listeners) listener() }
}
