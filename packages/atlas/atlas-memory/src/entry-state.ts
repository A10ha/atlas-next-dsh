/** 知识状态与显式适用时间共用同一读取规则。 @module */
import type { MemoryEntry, MemoryLearningBatch, MemoryProposal, MemoryScope } from './types.ts'

/** 比较确切范围，个人范围不依赖目录。
 * @param left 第一个范围。
 * @param right 第二个范围。
 * @returns 是否相同。
 */
export function sameMemoryScope(left: MemoryScope, right: MemoryScope): boolean {
  if (left.kind === 'personal') return right.kind === 'personal'
  return right.kind !== 'personal' && left.kind === right.kind && left.key === right.key
}

/** 标识同一范围和类型下正文相同的知识点，保留大小写、数值与标点。
 * @param point 已保存或待学习的知识。
 * @returns 可用于精确比对的键。
 */
export function memoryPointKey(point: Pick<MemoryEntry, 'scope' | 'kind' | 'text'>): string {
  const { kind, scope, text } = point
  return JSON.stringify([kind, scope.kind, scope.kind === 'personal' ? null : scope.key, text.normalize('NFC').trim()])
}

/** 仅展示本批已观察的相关条目或与引文有相同来源版本的条目。
 * @param entry 供本人比对的当前条目。
 * @param proposal 请求新增的学习提案。
 * @param batch 支持该提案的冻结批次。
 * @returns 是否允许将该提案的依据补到此条。
 */
export function canSupportProposal(entry: MemoryEntry, proposal: MemoryProposal, batch: MemoryLearningBatch): boolean {
  if (proposal.change !== 'create' || proposal.kind !== entry.kind || !sameMemoryScope(proposal.scope, entry.scope) ||
    !entry.enabled || !(entry.status === 'candidate' || isActiveMemory(entry))) return false
  return batch.targets.some(target => target.id === entry.id && target.version === entry.version) ||
    batch.sources.some(ref => proposal.citations.some(citation => citation.sourceId === ref.id) &&
      entry.source.refs?.some(existing => existing.id === ref.id && existing.version === ref.version))
}

/** 取同一做法正文每个独立案例最近完成的检查，新运行与中断保留之前的结论。
 * @param entry 方法及其样例记录。
 * @returns 每个案例可用于当前做法的最近结果，按运行倒序。
 */
export function methodCaseResults(entry: MemoryEntry): MemoryEntry['validations'] {
  if (!entry.validations.length) return []
  const revisions = new Set(entry.history.filter(prior => prior.text === entry.text).map(prior => prior.revision))
  revisions.add(entry.revision)
  const seen = new Set<string>()
  return entry.validations.toReversed().filter((probe) => {
    if (!revisions.has(probe.revision) || (probe.status !== 'passed' && probe.status !== 'failed')) return false
    const key = JSON.stringify([probe.format, probe.prompt.trim(), probe.expected.trim()])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 已知失败阻止复用，只有当前修订的实测通过才标记已验证。
 * @param entry 方法及其样例记录。
 * @returns 当前做法的检查结论。
 */
export function methodCheckState(entry: MemoryEntry): 'passed' | 'failed' | 'unverified' {
  const cases = methodCaseResults(entry)
  if (cases.some(probe => probe.status === 'failed')) return 'failed'
  return cases.some(probe => probe.revision === entry.revision) ? 'passed' : 'unverified'
}

/** 判断当前记录能否用于回答，不将未知时间解释为过期。
 * @param entry 当前权威知识版本。
 * @param at 本次读取时间，单位毫秒；结束时间不包含该时刻。
 * @returns 是否已确认、启用、在有效时间内，且做法获得本人采纳并无已知样例失败。
 */
export function isActiveMemory(entry: MemoryEntry, at = Date.now()): boolean {
  if (!entry.enabled || entry.status !== 'confirmed' || (entry.validFrom != null && at < entry.validFrom) ||
    (entry.validUntil != null && at >= entry.validUntil)) return false
  if (entry.kind !== 'method') return true
  const check = methodCheckState(entry)
  return check !== 'failed' && (entry.methodAdoption?.revision === entry.revision || check === 'passed')
}

/** 检查可选时间区间，缺少的端点表示没有该端限制。
 * @param value 待保存的时间信息。
 * @returns 有限时间且起点严格早于终点。
 */
export function validMemoryPeriod(value: { validFrom?: number | null | undefined; validUntil?: number | null | undefined }): boolean {
  return (value.validFrom == null || Number.isFinite(value.validFrom)) &&
    (value.validUntil == null || Number.isFinite(value.validUntil)) &&
    (value.validFrom == null || value.validUntil == null || value.validFrom < value.validUntil)
}

/** 按左闭右开判断两个事实是否能在同一时刻生效。
 * @param left 第一个事实的起止时刻。
 * @param right 第二个事实的起止时刻。
 * @returns 相邻区间不重叠。
 */
export function memoryPeriodsOverlap(left: Pick<MemoryEntry, 'validFrom' | 'validUntil'>,
  right: Pick<MemoryEntry, 'validFrom' | 'validUntil'>): boolean {
  return (left.validFrom ?? -Infinity) < (right.validUntil ?? Infinity) &&
    (right.validFrom ?? -Infinity) < (left.validUntil ?? Infinity)
}

/** 已确认的时序事实可作为迟到证据的对照。
 * @param entry 读取中的持久条目。
 * @returns 可参与时序比较的事实。
 */
export function isDatedFact(entry: MemoryEntry): boolean {
  return entry.kind === 'fact' && entry.enabled && entry.status === 'confirmed' &&
    (entry.validFrom != null || entry.validUntil != null)
}
