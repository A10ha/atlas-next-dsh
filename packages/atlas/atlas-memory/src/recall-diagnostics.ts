/** 召回诊断只保留有界标识、版本和决策，不保存正文及查询原文。 @module */
import { createHash } from 'node:crypto'
import type { MemoryEntry, MemoryRetrievalResult } from './types.ts'
import { methodCheckState } from './entry-state.ts'

type Stage = 'eligibility' | 'selection'
type Reason = 'eligible' | 'answer-feedback' | 'scope' | 'candidate' | 'withdrawn' | 'forgotten' | 'disabled' |
  'validity' | 'method-failed' | 'method-unadopted' | 'source' | 'stale' | 'not-retrieved' | 'schedule-check' |
  'profile-limit' | 'entry-limit' | 'character-limit' | 'selected' | 'context-limit'
interface Decisions {
  total: number
  omitted: number
  counts: Partial<Record<Reason, number>>
  rows: { id: MemoryEntry['id']; version: string; reason: Reason }[]
}

/** 对完整文本计算摘要，日志不重复保存用户原文。
 * @param text 实际文本。
 * @returns SHA-256 摘要。
 */
export function recallTextHash(text: string): string { return createHash('sha256').update(text).digest('hex') }

/** 只在有效状态判断已经拒绝记录后解释原因，不参与准入决定。
 * @param entry 已被拒绝的记录。
 * @returns 可核对的失效类别。
 */
export function inactiveRecallReason(entry: MemoryEntry): Reason {
  if (entry.status !== 'confirmed') return entry.status
  if (!entry.enabled) return 'disabled'
  if (entry.kind === 'method') {
    if (methodCheckState(entry) === 'failed') return 'method-failed'
    if (entry.methodAdoption?.revision !== entry.revision && methodCheckState(entry) !== 'passed') return 'method-unadopted'
  }
  return 'validity'
}

/** 单次 pre-step 的诊断收集器；调用方拥有发布及清理，不改变知识或模型消息。 */
export class RecallDiagnostic {
  /** 实际检索文本的摘要，不含原文。 */
  readonly queryHash: string
  /** 完整检索文本字符数，不把截断长度当作完整输入。 */
  readonly queryChars: number
  /** 分支计数包含未展示引用，同一条目可依次产生多次决定。 */
  readonly stages: Record<Stage, Decisions> = {
    eligibility: { total: 0, omitted: 0, counts: {}, rows: [] },
    selection: { total: 0, omitted: 0, counts: {}, rows: [] },
  }
  /** 最终已观察到的会话召回禁用原因；null 表示未被这些会话规则阻止。 */
  blocked: 'recall-disabled' | 'temporary' | 'not-owner' | null = null
  /** 已完成检索的版本、覆盖与有界特征；null 表示没有完成检索。 */
  retrieval: Pick<MemoryRetrievalResult, 'revision' | 'coverage' | 'diagnostics'> | null = null
  /** @param query 实际检索文本，只保留摘要。
   * @param limit 每个阶段最多保留的条目数。
   */
  constructor(query: string, readonly limit: number) {
    this.queryHash = recallTextHash(query); this.queryChars = query.length
  }
  /** 记录实际分支，总数包含未展示条目。
   * @param stage 决策阶段。
   * @param entry 当前观察版本。
   * @param reason 实际结果。
   */
  record(stage: Stage, entry: MemoryEntry, reason: Reason): void {
    const target = this.stages[stage]
    target.total++; target.counts[reason] = (target.counts[reason] ?? 0) + 1
    if (target.rows.length < this.limit) target.rows.push({ id: entry.id, version: entry.version, reason })
    else target.omitted++
  }
}
