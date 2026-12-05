/** 学习方式与暂停控制，不隐式授权来源或发送内容。 @module */
import { Button, Select, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryLearningSettings } from '@deepseek-ai/dsh-atlas-memory/types'
import css from './LearningPreferences.module.css'

/** 用户明确选择的长期知识学习方式。 */
export type LearningMode = MemoryLearningSettings['mode']

/** 显示已读策略，来源与模型许可由所属设置区提供。 @param props 已确认方式与变更操作。 @returns 学习方式选择。 */
export function LearningStrategy({ mode, paused, disabled, onMode, onPaused, t }: {
  mode: LearningMode
  paused: boolean
  disabled: boolean
  onMode(this: void, value: LearningMode): void
  onPaused(this: void, value: boolean): void
  t: TranslateNS<'atlas.memory'>
}) {
  return <div className={css.strategy}>
    <div className={css.strategyControls}>
      <label className={css.mode}>{t('learning.mode')}
        <Select aria-label={t('learning.mode')} value={mode} disabled={disabled}
          options={(['manual', 'review', 'automatic'] as const).map(value => ({ value, label: t(`learning.mode.${value}`) }))}
          onChange={(value) => { onMode(value as LearningMode) }} />
      </label>
      {mode !== 'manual' && <Tooltip label={t(`learning.mode.${mode}.hint`)} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('help')}><IconInfoOutlineRegular size={14} /></Button></Tooltip>}
      {mode !== 'manual' && <Button variant="outline" disabled={disabled}
        onClick={() => { onPaused(!paused) }}>{t(paused ? 'learning.resume' : 'learning.pause')}</Button>}
    </div>
    {paused && mode !== 'manual' && <p className={css.hint} role="status">{t('learning.paused')}</p>}
  </div>
}
