/** 通用设置中的全局便签开关。 @module */
import { useState } from 'react'
import { Button, Switch, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { createCaptureStore } from './capture-store.ts'
import css from './Capture.module.css'
/** 开关先确认待保存正文，再提交原生设置。 */
export interface CapturePreferenceInjected {
  /**
   * 切换功能前确认待保存内容，失败保留功能与草稿。
   * @param enabled 是否启用便签。
   * @returns 原生设置确认后的完成信号。
   */
  setEnabled(this: void, enabled: boolean): Promise<void>
}
/**
 * 展示便签总开关，不把部署级保存间隔暴露为必填表单。
 * @param props 共享视图、设置写入和文案。
 * @returns 通用设置行。
 */
export function CapturePreference({ useStore, setEnabled, t }: PropsRuntime<'settings.general.item'> &
  PropsStore<ReturnType<typeof createCaptureStore>> & PropsLocale<'atlas.workbench'> & InjectFace<CapturePreferenceInjected>) {
  const state = useStore(value => value)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return <div className={css.preference}>
    <div><div className={css.preferenceTitle}>{t('quickCapture')}<Tooltip label={t('capturePreferenceHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('captureHelp')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div>
      {failed && <div role="alert">{t('capturePreferenceFailed')}</div>}</div>
    <Switch checked={state.enabled} disabled={!state.ready || !state.writable || busy} label={t('captureEnabled')}
      onChange={(enabled) => {
        setFailed(false); setBusy(true)
        void setEnabled(enabled).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
      }} />
  </div>
}
