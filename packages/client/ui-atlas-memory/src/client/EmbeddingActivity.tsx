/** 后台准备结束时发出一次全局提示。 @module */
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasEmbeddingIndexId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { EmbeddingActivityView } from './embedding-index.ts'

/** 主界面与偏好页读取同一准备任务，不另行查询目录。 */
export interface EmbeddingActivityInjected {
  hooks: { embeddingActivity: HostObservable<EmbeddingActivityView> }
  dismissEmbeddingActivityNotice(this: void, id: AtlasEmbeddingIndexId): void
}

/** 结果提示的生命周期由应用壳持有，不随偏好页关闭而丢失。
 * @param props 已确认的任务终态和按任务身份关闭的操作。
 * @returns 一次性结果提示。
 */
export function EmbeddingActivityNotice({ useEmbeddingActivity, dismissEmbeddingActivityNotice, t }:
  PropsRuntime<'shell.overlay'> & PropsLocale<'atlas.memory'> & InjectFace<EmbeddingActivityInjected>) {
  const notice = useEmbeddingActivity(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={t(`semantic.global.${notice.state}`)}
    {...notice.state === 'completed' ? { tone: 'success' as const } : notice.state === 'cancelled' ? {} :
      { icon: <IconWarningOutlineRegular size={16} /> }}
    onDone={() => { dismissEmbeddingActivityNotice(notice.id) }} />
}
