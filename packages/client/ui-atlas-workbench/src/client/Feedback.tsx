/** 素材编辑的全局操作反馈。 @module */
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
/** 每次反馈具有独立序号，旧定时器不能关闭新反馈。 */
export interface MaterialFeedback { readonly kind: 'saved' | 'failed' | 'captureSaved' | 'answerCaptureFailed' | 'captureBlocked' | 'sourceUnavailable' | null; readonly sequence: number }
/** 编辑区关闭后仍显示提交结果。 @param props 全局反馈源。 @returns 短暂反馈。 */
export function MaterialNotice({ useNotice, dismiss, t }: InjectFace<{ hooks: { notice: HostObservable<MaterialFeedback> }; dismiss(this: void, sequence: number): void }> & PropsLocale<'atlas.workbench'>) {
  const notice = useNotice(value => value)
  return notice.kind === null ? null : <Toast key={notice.sequence} text={t(notice.kind === 'saved' ? 'saved' : notice.kind === 'failed' ? 'operationFailed' : notice.kind)} {...notice.kind === 'saved' || notice.kind === 'captureSaved' ? { tone: 'success' as const } : {}}
    onDone={() => { dismiss(notice.sequence) }} />
}
