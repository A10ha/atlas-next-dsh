/** Bot 导航使用 Lucide 官方 Bot 图标，ISC 许可见包内 THIRD-PARTY-NOTICES.txt。 */
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
/**
 * @param props 侧栏图标尺寸。
 * @returns 装饰图标。
 */
export function ChannelIcon({ size }: Pick<PropsRuntime<'sidebar.panellist'>, 'size'>) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon="atlas-bot">
    <path d="M12 8V4H8" />
    <rect width="16" height="12" x="4" y="8" rx="2" />
    <path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
  </svg>
}
