/** Bot 搜索结果和用户消息共用机器人标识。 */
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionGroupSnapshot } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { ChannelIcon } from './icon.tsx'
import css from './SessionDecorations.module.css'

/** Bot 会话行只订阅自身是否属于 Bot 分区。 */
export interface BotSessionInjected {
  readonly hooks: { readonly botSessionGroup: HostObservable<SessionGroupSnapshot> }
}

/**
 * @param props 原生会话行及分组身份。
 * @returns Bot 行图标，普通会话不增加标识。
 */
export function BotSessionLeading({ sessionId, useBotSessionGroup }: PropsRuntime<'sidebar.session.row.leading'> & InjectFace<BotSessionInjected>) {
  const bot = useBotSessionGroup(group => group.sessionIds.includes(sessionId))
  return bot ? <span className={css.rowIcon}><ChannelIcon size={14} /></span> : null
}

/**
 * @param props 原生用户消息的来源文案。
 * @returns 不折叠正文的短来源标记。
 */
export function BotMessageSource({ t }: PropsLocale<'atlas.channels'>) {
  return <span className={css.messageSource}><ChannelIcon size={12} /><span>{t('title')}</span></span>
}
