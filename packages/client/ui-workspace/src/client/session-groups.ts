/** 会话显示分组注册表，订阅和显示身份随注册一起释放。 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionGroupDefinition, SessionGroupView, SessionGroupsSnapshot } from './contract/session-groups.ts'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 分组注册与原生工作区相互独立，不写入 Session 或工作区成员。 */
export class SessionGroups {
  /** 供框架 hook 读取的不可变显示分类快照。 */
  readonly source = createSnapshotStore<SessionGroupsSnapshot>({ groups: [], ready: true })
  private readonly entries = new Map<string, { value: SessionGroupView; stop: () => void }>()

  /**
   * 订阅一项分组，并立即向现有浏览器发布分类。
   * @param definition 分组数据源和可选重试动作。
   * @returns 幂等注销函数，同时停止数据订阅。
   */
  register(definition: SessionGroupDefinition): () => void {
    if (this.entries.has(definition.id)) throw new Error(`ui-workspace: duplicate Session group ${definition.id}`)
    const initial = definition.source.getSnapshot()
    const entry = { value: {
      ...initial, id: definition.id, key: `session-group:${definition.id}`, initialized: initial.state === 'ready',
      ...(definition.hideFromSidebar ? { hideFromSidebar: true } : {}),
      ...(definition.retry === undefined ? {} : { retry: definition.retry }),
    } satisfies SessionGroupView, stop: () => {} }
    const update = (): void => {
      if (this.entries.get(definition.id) !== entry) return
      const next = definition.source.getSnapshot()
      const previous = entry.value
      const sessionIds = next.state === 'ready' ? next.sessionIds : previous.sessionIds
      const value: SessionGroupView = { ...next, id: definition.id, key: previous.key,
        initialized: previous.initialized || next.state === 'ready', sessionIds,
        ...(previous.hideFromSidebar ? { hideFromSidebar: true } : {}),
        ...(definition.retry === undefined ? {} : { retry: definition.retry }) }
      if (value.state === previous.state && value.title === previous.title && value.initialized === previous.initialized
        && (value.state !== 'error' || previous.state === 'error' && value.error === previous.error)
        && sessionIds.length === previous.sessionIds.length && sessionIds.every((id, index) => id === previous.sessionIds[index])) return
      entry.value = value
      this.publish()
    }
    this.entries.set(definition.id, entry)
    try { entry.stop = definition.source.subscribe(update); update(); this.publish() }
    catch (error: unknown) { entry.stop(); this.entries.delete(definition.id); this.publish(); throw error }
    let active = true
    return () => {
      if (!active) return
      active = false
      entry.stop()
      this.entries.delete(definition.id)
      this.publish()
    }
  }

  /** 停止全部订阅；已注销的数据源不能继续改变显示分类。 */
  dispose(): void {
    for (const entry of this.entries.values()) entry.stop()
    this.entries.clear()
    this.publish()
  }

  private publish(): void {
    const seen = new Set<string>()
    const groups = [...this.entries.values()].map(({ value }) => ({ ...value,
      sessionIds: value.sessionIds.filter((id) => { if (seen.has(id)) return false; seen.add(id); return true }),
    }))
    this.source.set({ groups, ready: groups.every(group => group.initialized) })
  }
}

/**
 * 只过滤普通区域的显示快照；完整列表仍供搜索、导航和保存顺序使用。
 * @param list Session Controller 原始列表。
 * @param groups 已注册的显示分类。
 * @returns 首次分类完成前不显示未分类会话，之后仅排除专属分组成员。
 */
export function ordinarySessions(list: SessionListState, groups: SessionGroupsSnapshot): SessionListState {
  const excluded = new Set<string>(groups.groups.flatMap(group => group.sessionIds))
  if (groups.ready && excluded.size === 0) return list
  const visible = (id: string): boolean => groups.ready && !excluded.has(id)
  const byId: Record<SessionId, SessionListState['byId'][SessionId]> = Object.fromEntries(
    Object.entries(list.byId).filter(([id]) => visible(id)),
  )
  return { ...list, ids: list.ids.filter(visible), byId }
}
