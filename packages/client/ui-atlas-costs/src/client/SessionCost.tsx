/** 输入框底部的当前会话人民币估算。 @module */
import { useEffect, useState } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { sessionCostCny } from './usage-records.ts'
import css from './Page.module.css'

type Estimate = ReturnType<typeof sessionCostCny>
/** 会话结算或价格变动后重新读取当前会话。 */
export interface SessionCostInjected {
  readonly hooks: { readonly costRevision: HostObservable<number | null> }
  readonly readSessionCost: (id: SessionId, signal: AbortSignal) => Promise<Estimate>
}

/** 收起的读数显示金额，悬停或轻触可查看未计价次数。
 * @param props 当前会话、估算读取操作和本地化文案。
 * @returns 有结算记录时显示的人民币费用，或读取失败提示。
 */
export function SessionCost({ sessionId, useCostRevision, readSessionCost, t }: PropsRuntime<'conversation.composer.dock'> &
  InjectFace<SessionCostInjected> & PropsLocale<'atlas.costs'>) {
  const revision = useCostRevision(value => value)
  const [reading, setReading] = useState<{ id: SessionId; estimate: Estimate } | null>(null)
  useEffect(() => {
    if (revision === null) return
    const controller = new AbortController()
    void readSessionCost(sessionId, controller.signal).then((estimate) => {
      if (!controller.signal.aborted) setReading({ id: sessionId, estimate })
    })
    return () => { controller.abort() }
  }, [sessionId, revision, readSessionCost])
  if (revision !== null && reading?.id !== sessionId) return null
  const estimate = revision === null ? null : reading?.estimate
  if (estimate?.calls === 0) return null
  const amount = estimate?.cny?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })
  const missing = estimate?.missing ?? 0
  const label = amount === undefined ? t(estimate ? 'records.unpriced' : 'sessionCost.unavailable')
    : t(missing ? 'sessionCost.partial' : 'sessionCost.amount', { amount })
  const hint = t('sessionCost.title') + ' · ' + label + (missing ? ' · ' + t('records.unpricedCount', { count: missing }) : '')
  return <Tooltip label={hint} openOnClick portal>
    <button type="button" className={css.sessionCost} data-composer-stat="atlas-session-cost" aria-label={hint}>{label}</button>
  </Tooltip>
}
