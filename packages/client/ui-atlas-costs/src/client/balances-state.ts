/** 余额元数据只在读取、显式查询或配置变化时刷新。 @module */
import type { BalanceCatalog } from '@deepseek-ai/dsh-atlas-balances/types'
import type { CostsKey } from './locales.ts'

/** 插件生命周期内的查询视图，不持久化远端金额。 */
export interface BalancesState {
  catalog: BalanceCatalog | null
  failed: boolean
  pending: Readonly<Record<string, 'query' | 'save'>>
  notice: { id: number; key: CostsKey } | null
}
