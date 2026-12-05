/** 原生聊天记录搜索的请求、取消与分页状态。 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionMessageSearchRequest, SessionMessageSearchHit, SessionMessageSearchPage } from '@deepseek-ai/dsh-session-query/types'

/** 入口预设的范围；省略身份和目录时搜索全部可访问会话。 */
export interface MessageSearchScope {
  readonly sessionIds?: readonly SessionId[]
  readonly cwd?: string
  readonly label?: string
  readonly query?: string
}

/** 用户选择的查询条件。 */
export interface MessageSearchFilters {
  readonly query: string
  readonly kind: SessionMessageSearchRequest['kind']
  readonly role: SessionMessageSearchRequest['role']
  readonly period: 'all' | '7' | '30' | 'custom'
  readonly fromDate: string
  readonly toDate: string
}

/** 查询结果与当前条件来自同一次请求，关闭后不会发布迟到结果。 */
export interface MessageSearchState {
  readonly open: boolean
  readonly scope: MessageSearchScope
  readonly initialScope: MessageSearchScope
  readonly filters: MessageSearchFilters
  readonly items: readonly SessionMessageSearchHit[]
  readonly nextCursor?: SessionMessageSearchPage['nextCursor']
  readonly loading: boolean
  readonly opening?: SessionMessageSearchHit | undefined
  readonly error: 'query' | 'stale' | 'date' | 'open' | null
}

const initialFilters = (): MessageSearchFilters => ({ query: '', kind: 'all', role: 'all', period: 'all', fromDate: '', toDate: '' })

/** 一个全局弹窗共用的查询控制器，不保存第二份聊天历史。 */
export class MessageSearchController {
  /** 弹窗与查询结果共用的稳定快照。 */
  readonly source = createSnapshotStore<MessageSearchState>({
    open: false, scope: {}, initialScope: {}, filters: initialFilters(), items: [], loading: false, error: null,
  })
  private pending: AbortController | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  private queryTime = 0
  private opening: AbortController | undefined

  /**
   * @param search 原生 Session Controller 的有界查询。
   */
  constructor(private readonly search: (request: SessionMessageSearchRequest, signal: AbortSignal) => Promise<SessionMessageSearchPage>,
    private readonly navigate: (item: SessionMessageSearchHit, query: string, signal: AbortSignal) => Promise<void>) {}

  /**
   * 打开同一搜索界面，并立即查询入口指定的范围。
   * @param scope 可选会话、目录和初始关键词。
   */
  open(scope: MessageSearchScope = {}): void {
    if (this.disposed) return
    this.cancel()
    this.source.set({ open: true, scope, initialScope: scope, filters: { ...initialFilters(), query: scope.query ?? '' }, items: [], loading: false, error: null })
    void this.run(false)
  }

  /** 关闭弹窗并取消尚未完成的搜索。 */
  close(): void { this.cancel(); this.source.set({ ...this.source.getSnapshot(), open: false, loading: false, opening: undefined }) }

  /**
   * 修改用户条件；输入防抖，筛选立即生效。
   * @param patch 已变更的条件。
   */
  update(patch: Partial<MessageSearchFilters>): void {
    this.cancel()
    const previous = this.source.getSnapshot()
    this.source.set({ ...previous, filters: { ...previous.filters, ...patch },
      items: [], nextCursor: undefined, loading: true, error: null, opening: undefined })
    if (patch.query !== undefined) this.timer = setTimeout(() => { this.timer = undefined; void this.run(false) }, 250)
    else void this.run(false)
  }

  /**
   * 修改范围并从第一页重新查询。
   * @param scope 用户选中的会话或目录。
   */
  setScope(scope: MessageSearchScope): void {
    this.cancel()
    this.source.set({ ...this.source.getSnapshot(), scope, items: [], nextCursor: undefined,
      loading: false, error: null, opening: undefined })
    void this.run(false)
  }

  /** 继续当前结果；出错后保留已加载的记录。 */
  more(): void { if (!this.source.getSnapshot().loading && this.opening === undefined) void this.run(true) }
  /** 从第一页重新查询，不继续失效的游标。 */
  refresh(): void {
    this.cancel()
    this.source.set({ ...this.source.getSnapshot(), opening: undefined })
    void this.run(false)
  }

  /** 等目标会话打开后才关闭搜索，失败时保留同一命中供重试。
   * @param item 用户选中的命中，重试时使用已保存的命中。
   */
  async openResult(item = this.source.getSnapshot().opening): Promise<void> {
    const state = this.source.getSnapshot()
    if (!state.open || this.disposed || state.loading || item === undefined) return
    this.opening?.abort()
    const controller = new AbortController()
    this.opening = controller
    this.source.set({ ...state, opening: item, error: null })
    try {
      await this.navigate(item, state.filters.query, controller.signal)
      if (!controller.signal.aborted) this.close()
    } catch (_error) {
      if (!controller.signal.aborted) this.source.set({ ...this.source.getSnapshot(), error: 'open' })
    } finally {
      if (this.opening === controller) this.opening = undefined
    }
  }
  /** 释放计时器和请求；卸载后不再接受新搜索。 */
  dispose(): void { this.disposed = true; this.cancel() }

  private cancel(): void {
    clearTimeout(this.timer); this.timer = undefined; this.pending?.abort(); this.pending = undefined
    this.opening?.abort(); this.opening = undefined
  }

  private async run(append: boolean): Promise<void> {
    const state = this.source.getSnapshot()
    if (this.disposed || !state.open || append && state.nextCursor === undefined) return
    if (!append) this.queryTime = Date.now()
    const { filters, scope } = state
    const from = filters.period === 'custom' && filters.fromDate !== '' ? new Date(`${filters.fromDate}T00:00:00`).getTime()
      : filters.period === '7' || filters.period === '30' ? this.queryTime - Number(filters.period) * 86400000 : undefined
    const to = filters.period === 'custom' && filters.toDate !== '' ? new Date(`${filters.toDate}T23:59:59.999`).getTime() : undefined
    if (from !== undefined && !Number.isFinite(from) || to !== undefined && !Number.isFinite(to)
      || from !== undefined && to !== undefined && from > to) {
      this.source.set({ ...state, loading: false, error: 'date' }); return
    }
    const controller = new AbortController()
    this.pending = controller
    this.source.set({ ...state, items: append ? state.items : [],
      nextCursor: append ? state.nextCursor : undefined, loading: true, error: null })
    try {
      const page = await this.search({ query: filters.query, kind: filters.kind, role: filters.role,
        ...(scope.sessionIds === undefined ? {} : { sessionIds: scope.sessionIds }), ...(scope.cwd === undefined ? {} : { cwd: scope.cwd }),
        ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), limit: 20,
        ...(append && state.nextCursor !== undefined ? { cursor: state.nextCursor } : {}),
      }, controller.signal)
      if (controller.signal.aborted) return
      this.source.set({ ...state, items: append ? [...state.items, ...page.items] : page.items,
        nextCursor: page.nextCursor, loading: false, error: null })
    } catch (error: unknown) {
      if (controller.signal.aborted) return
      const stale = error instanceof Error && (error.message.includes('SESSION_QUERY_STALE_CURSOR')
        || append && error.message.includes('SESSION_QUERY_INVALID_CURSOR'))
      this.source.set({ ...state, loading: false, error: stale ? 'stale' : 'query' })
    } finally { if (this.pending === controller) this.pending = undefined }
  }
}
