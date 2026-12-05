/** 记忆库的待审核清单由当前条目与学习提案合并生成。 @module */
import { isActiveMemory, memoryPointKey, methodCheckState } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import type { MemoryEntry, MemoryProposal, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'

/** 判断条目是否需要本人确认或重新审核做法。
 * @param entry 当前条目。
 * @returns 是否归入待审核清单。
 */
export function awaitsReview(entry: MemoryEntry): boolean {
  return entry.status === 'candidate' || entry.kind === 'method' && entry.status === 'confirmed' && entry.enabled &&
    !isActiveMemory({ ...entry, validFrom: null, validUntil: null })
}

/** 按最近变化排列候选条目和仍需处理的学习提案。
 * @param catalog 当前记忆库快照。
 * @returns 带来源类型的审核行。
 */
export function reviewList(catalog: MemorySnapshot | null): (
  { kind: 'entry'; value: MemoryEntry; at: number } | { kind: 'proposal'; value: MemoryProposal; at: number }
)[] {
  const proposals = catalog?.governance?.proposals.filter(value => value.status === 'pending' || value.status === 'stale')
    .map(value => ({ kind: 'proposal' as const, value, at: value.at })) ?? []
  const covered = new Set(proposals.filter(({ value }) => value.change === 'create' && value.status === 'pending')
    .map(({ value }) => memoryPointKey(value)))
  const entries = catalog?.entries.filter(value => awaitsReview(value) && !(value.status === 'candidate' && value.enabled &&
      (value.kind !== 'method' || methodCheckState(value) !== 'failed') && covered.has(memoryPointKey(value))))
    .map(value => ({ kind: 'entry' as const, value, at: value.updatedAt })) ?? []
  return [...entries, ...proposals].sort((left, right) => right.at - left.at)
}
