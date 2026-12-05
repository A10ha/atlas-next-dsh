/** 从 Bot 领域身份与界面语言发布侧栏分组，不读取会话日志。 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionGroupSnapshot } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ChannelView } from './catalog.ts'

/** 保留稳定快照，并将目录和语言变化合并到同一分组源。 */
export class BotSessionGroupSource {
  private value: SessionGroupSnapshot
  private readonly listeners = new Set<() => void>()
  private readonly releases: readonly (() => void)[]
  /** 供原生工作区与会话行共同消费的分组身份。 */
  readonly source: HostObservable<SessionGroupSnapshot> = {
    getSnapshot: () => this.value,
    subscribe: (listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } },
  }
  /**
   * @param catalog 已有 Bot 目录源。
   * @param locale 原生语言变化源。
   * @param title 当前语言的分组标题。
   * @param error 当前语言的目录错误说明。
   */
  constructor(private readonly catalog: HostObservable<ChannelView>, locale: Pick<HostObservable<object>, 'subscribe'>,
    private readonly title: () => string, private readonly error: () => string) {
    this.value = this.read()
    this.releases = [catalog.subscribe(() => { this.update() }), locale.subscribe(() => { this.update() })]
  }
  private read(): SessionGroupSnapshot {
    const snapshot = this.catalog.getSnapshot()
    const base = { title: this.title(), sessionIds: snapshot.catalog?.sessionIds ?? [] }
    return snapshot.status === 'error' ? { ...base, state: 'error', error: this.error() } : { ...base, state: snapshot.status }
  }
  private update(): void {
    const next = this.read()
    if (next.title === this.value.title && next.state === this.value.state
      && (next.state !== 'error' || this.value.state === 'error' && next.error === this.value.error)
      && next.sessionIds.length === this.value.sessionIds.length
      && next.sessionIds.every((id, i) => id === this.value.sessionIds[i])) return
    this.value = next
    for (const listener of this.listeners) listener()
  }
  /** 释放订阅；销毁后不再更新分组。 */
  dispose(): void { for (const release of this.releases) release(); this.listeners.clear() }
}
