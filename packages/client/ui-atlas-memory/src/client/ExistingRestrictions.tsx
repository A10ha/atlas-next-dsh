/** 已保存的候选写入与会话例外，不扩大旧许可。 @module */
import { useState } from 'react'
import { Button, Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryControls } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MemoryInjected } from './MemoryPage.tsx'
import css from './LearningPreferences.module.css'

/** 仅有旧限制时提供按需恢复；清除覆盖先显示行内确认。 @param props 当前控制版本和会话名称。 @returns 已有限制区域或空。 */
export function ExistingRestrictions({ controls, revision, currentSessionId, currentSessionTitle, busy, onControls, t }: {
  controls: MemoryControls
  revision: number
  currentSessionId?: SessionId | undefined
  currentSessionTitle?: string | undefined
  busy: boolean
  onControls: MemoryInjected['onControls']
  t: TranslateNS<'atlas.memory'>
}) {
  const [clearing, setClearing] = useState<'current' | 'all' | null>(null)
  const count = Object.keys(controls.sessions).length
  const current = currentSessionId === undefined ? undefined : controls.sessions[currentSessionId]
  const others = count - (current === undefined ? 0 : 1)
  if (controls.capture && count === 0) return null
  return <section className={css.restrictions} aria-label={t('legacy.title')}>
    <h3>{t('legacy.title')}</h3>
    <div className={css.sources}>
      <p className={css.hint}>{t('legacy.hint')}</p>
      <Checkbox label={t('capture')} checked={controls.capture} disabled={busy} onChange={(capture) => {
        void onControls({ ifRevision: revision, value: { ...controls, capture } })
      }} />
      {currentSessionId !== undefined && current !== undefined && <section className={css.sources}>
        <h3>{currentSessionTitle || t('legacy.currentSession')}</h3>
        <Checkbox label={t('legacy.sessionRecall')} checked={current.recall} disabled={busy} onChange={(recall) => {
          void onControls({ ifRevision: revision, value: { ...controls,
            sessions: { ...controls.sessions, [currentSessionId]: { ...current, recall } } } })
        }} />
        <Checkbox label={t('legacy.sessionCapture')} checked={current.capture} disabled={busy} onChange={(capture) => {
          void onControls({ ifRevision: revision, value: { ...controls,
            sessions: { ...controls.sessions, [currentSessionId]: { ...current, capture } } } })
        }} />
        <Button variant="ghost" disabled={busy} onClick={() => { setClearing('current') }}>{t('legacy.removeCurrent')}</Button>
      </section>}
      {others > 0 && <div className={css.runtimeControls}>
        <span className={css.hint}>{t('legacy.otherCount', { count: others })}</span>
        <Button variant="ghost" disabled={busy} onClick={() => { setClearing('all') }}>{t('legacy.clearAll')}</Button>
      </div>}
      {clearing !== null && <div className={css.sources} role="group" aria-label={t('legacy.confirmTitle')}>
        <p className={css.hint}>{clearing === 'all' ? t('legacy.confirmAll', { count }) : t('legacy.confirmCurrent')}</p>
        <div className={css.runtimeControls}>
          <Button variant="outline" disabled={busy} onClick={() => {
            const sessions: MemoryControls['sessions'] = clearing === 'all' ? {} :
              Object.fromEntries(Object.entries(controls.sessions).filter(([id]) => id !== currentSessionId))
            void onControls({ ifRevision: revision, value: { ...controls, sessions } })
              .then((saved) => { if (saved) setClearing(null) })
          }}>{t('legacy.confirmRemove')}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => { setClearing(null) }}>{t('cancel')}</Button>
        </div>
      </div>}
    </div>
  </section>
}
