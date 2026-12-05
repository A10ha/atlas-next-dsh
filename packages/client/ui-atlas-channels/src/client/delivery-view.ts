/**
 * 投递可视化只汇总当前保留的实际记录，所有状态均计入分母。
 * @module
 */
import type { ChannelDelivery } from '@deepseek-ai/dsh-atlas-channels/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'

/** 状态横条与会话筛选使用同一分组。 */
export type DeliveryGroup = 'delivered' | 'active' | 'failed' | 'unknown' | 'other'
/** 按横条显示顺序排列的分组。 */
export const deliveryGroups: readonly DeliveryGroup[] = ['delivered', 'active', 'failed', 'unknown', 'other']
/**
 * 确定一条实际记录的分组。
 * @param delivery Host 投递记录。
 * @returns 唯一的状态分组。
 */
export function deliveryGroup(delivery: ChannelDelivery): DeliveryGroup {
  switch (delivery.status) {
    case 'received': case 'running': case 'delivering': return 'active'
    case 'delivered': return 'delivered'
    case 'failed': return 'failed'
    case 'unknown': return 'unknown'
    case 'desktop': case 'cancelled': return 'other'
    default: return assertNever(delivery.status)
  }
}
