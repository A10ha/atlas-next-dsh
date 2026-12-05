/** 以当前参考单价估算已结算调用，按币种列出金额和覆盖缺口。 @module */
import type { ReferencePrice, UsageCall } from '@deepseek-ai/dsh-atlas-costs/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { estimateCost } from './usage-records.ts'
import css from './UsagePage.module.css'
type Copy = PropsLocale<'atlas.costs'>['t']
/** 按币种显示已知小计；没有调用或不能计价时给出原因。
 * @param props 周期调用、有效单价和界面文案。
 * @returns 金额与未计价调用数。
 */
export function Cost({ calls, prices, individual = false, t }: {
  calls: readonly UsageCall[]
  prices: readonly ReferencePrice[]
  individual?: boolean
  t: Copy
}) {
  const cost = estimateCost(calls, prices)
  if (calls.length === 0) return <span>{t('records.noCalls')}</span>
  if (individual && cost.missing > 0) return <span className={css.muted}>{t('records.unpriced')}</span>
  return <span className={css.cost}>{cost.amounts.length === 0 && <span>{t('records.unpriced')}</span>}{cost.amounts.map(row => <span className={css.amount} key={row.currency}><small>{row.currency}</small>{' '}{row.amount.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 6 })}</span>)}
    {cost.missing > 0 && <span className={css.muted}>{t('records.unpricedCount', { count: cost.missing })}</span>}</span>
}
