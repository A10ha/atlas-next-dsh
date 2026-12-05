/** 插件提供的会话显示分组，不改变工作区或 Session 数据。 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 标题和错误由提供方本地化；首次 ready 才确认完整分类。 */
export type SessionGroupSnapshot = {
  readonly title: string
  readonly sessionIds: readonly SessionId[]
} & ({ readonly state: 'loading' | 'ready' } | { readonly state: 'error'; readonly error: string })

/** 一个随注册方生命周期存在的会话分组。 */
export interface SessionGroupDefinition {
  readonly id: string
  readonly source: HostObservable<SessionGroupSnapshot>
  /** 保留搜索分类，在插件自己的页面提供会话入口。 */
  readonly hideFromSidebar?: true
  readonly retry?: () => void
}

/** 已注册分组的显示数据，重连期间保留最后确认的会话身份。 */
export type SessionGroupView = SessionGroupSnapshot & {
  readonly id: string
  readonly key: string
  readonly initialized: boolean
  readonly hideFromSidebar?: true
  readonly retry?: () => void
}

/** 注册列表与首次分类是否已经完成。 */
export interface SessionGroupsSnapshot {
  readonly groups: readonly SessionGroupView[]
  readonly ready: boolean
}
