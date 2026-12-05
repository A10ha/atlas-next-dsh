/** 从已有确认、启用和时间字段计算集合展示状态。 @module */
import type { MemoryMaterialsOwnerProps } from '@deepseek-ai/dsh-client-ui-atlas-memory/client'

/** 只表示记忆自身是否有效；会话范围与读取许可仍由记忆服务检查。
 * @param entry 集合中的记忆摘要。
 * @param now 本次展示的时间。
 * @returns 可用、未生效、过期、停用或原有审核状态。
 */
export function collectionStatus(entry: MemoryMaterialsOwnerProps['memories'][number], now: number):
  MemoryMaterialsOwnerProps['memories'][number]['status'] | 'available' | 'disabled' | 'expired' | 'future' | 'needs-review' {
  if (entry.status !== 'confirmed') return entry.status
  if (!entry.enabled) return 'disabled'
  if (entry.reviewRequired) return 'needs-review'
  if (entry.validUntil != null && entry.validUntil <= now) return 'expired'
  if (entry.validFrom != null && entry.validFrom > now) return 'future'
  return 'available'
}
