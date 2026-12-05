/**
 * Bot 目录与操作结果由 Host 驱动，组件只消费稳定快照。
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClientRemote, RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { ChannelCatalog, ChannelMutationResult } from '@deepseek-ai/dsh-atlas-channels/types'

/** 最近一次操作的独立反馈。 */
export interface ChannelNotice {
  readonly id: number
  readonly ok: boolean
  readonly code: string
}

/** 目录刷新失败仍保留上次成功内容。 */
export interface ChannelView {
  readonly catalog: ChannelCatalog | null
  readonly status: 'loading' | 'ready' | 'error'
  readonly busy: boolean
  readonly notice: ChannelNotice | null
  readonly checks: Readonly<Record<string, { readonly ok: boolean; readonly code: string; readonly at: number }>>
}

/** 串行提交用户操作；流更新使较早的查询结果失效。 */
export class ChannelCatalogSource {
  private value: ChannelView = { catalog: null, status: 'loading', busy: false, notice: null, checks: {} }
  private readonly listeners = new Set<() => void>()
  private disposed = false
  private generation = 0
  private noticeId = 0
  /** 框架绑定的唯一目录快照。 */
  readonly source: HostObservable<ChannelView> = {
    getSnapshot: () => this.value,
    subscribe: (listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } },
  }
  constructor(private readonly remote: Pick<ClientRemote['atlasChannels'], 'catalog'>) {}
  private active(): boolean { return !this.disposed }
  private publish(patch: Partial<ChannelView>): void {
    if (this.disposed) return
    this.value = { ...this.value, ...patch }
    for (const listener of this.listeners) listener()
  }
  /**
   * 接受 Host 实时目录，同时撤销旧查询的写入资格。
   * @param catalog 已确认目录。
   */
  accept(catalog: ChannelCatalog): void { this.generation++; this.publish({ catalog, status: 'ready' }) }
  /** 标记实时连接失效，保留可读内容。 */
  disconnected(): void { this.generation++; this.publish({ status: 'error' }) }
  /**
   * 读取当前 Host 目录。
   * @returns 当前读取结算。
   */
  async refresh(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.generation
    if (this.value.catalog === null) this.publish({ status: 'loading' })
    try {
      const result = await this.remote.catalog()
      if (generation !== this.generation) return
      this.publish(result.ok ? { catalog: result.value, status: 'ready' } : { status: 'error' })
    } catch (_error) {
      if (generation === this.generation) this.publish({ status: 'error' })
    }
  }
  /**
   * 提交操作并保存 Host 返回的结果码；失联不能视为已提交。
   * @param operation 已鉴权的领域操作。
   * @param checkNode 单次连接检查所属 Bot；省略时不更新检查记录。
   * @returns Host 是否确认成功。
   */
  async mutate(operation: () => Promise<RemoteResult<ChannelMutationResult>>, checkNode?: string): Promise<boolean> {
    if (this.value.busy || this.disposed) return false
    this.publish({ busy: true, notice: null })
    let ok = false
    let code = 'connection-lost'
    try {
      const result = await operation()
      if (!this.active()) return false
      ok = result.ok && result.value.ok
      code = result.ok ? result.value.code : result.error.code
    } catch (_error) {
      // 未收到 Host 确认，页面保留草稿与当前目录。
    } finally {
      await this.refresh()
      this.publish({ busy: false, notice: { id: ++this.noticeId, ok, code },
        ...(checkNode === undefined ? {} : { checks: { ...this.value.checks, [checkNode]: { ok, code, at: Date.now() } } }) })
    }
    return ok
  }
  /** 关闭全局操作反馈。 */
  dismiss(): void { this.publish({ notice: null }) }
  /**
   * 报告本地用户操作的结果。
   * @param ok 操作是否完成。
   * @param code 本地稳定结果码。
   */
  report(ok: boolean, code: string): void { this.publish({ notice: { id: ++this.noticeId, ok, code } }) }
  /** 释放后禁止迟到结果写入并清理监听。 */
  dispose(): void { this.disposed = true; this.generation++; this.listeners.clear() }
}
