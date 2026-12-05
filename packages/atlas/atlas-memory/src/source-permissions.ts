/** 可在 Host 与客户端共同核对的来源许可。 @module */
import type { MemoryGovernance, MemoryEvidenceRef } from './governance-types.ts'

/** 防止把明显凭据复制到长期知识。
 * @param text 模型提案或教学正文。
 * @returns 是否包含明确凭据模式。
 */
export function memoryContainsSecret(text: string): boolean {
  return /\b(?:sk-[A-Za-z0-9_-]{12,}|AKIA[A-Z0-9]{16})\b/u.test(text) ||
    /(?:api[_ -]?key|password|密码|密钥)\s*[:=：]\s*["']?[^\s"']{8,}/iu.test(text)
}
/** 检查来源版本、会话和排除区间。
 * @param governance 当前排除规则。
 * @param ref 待使用的确切来源。
 * @param use 显式操作可以选择仅被后台采集跳过的来源；未标注的旧区间始终受保护。
 * @returns 是否已被排除。
 */
export function isExcludedMemorySource(governance: MemoryGovernance, ref: MemoryEvidenceRef,
  use: 'automatic' | 'explicit' = 'automatic'): boolean {
  return governance.exclusions.some(value => (value.sourceId === ref.id && (value.allVersions === true
    || value.version === ref.version)) ||
    (ref.kind === 'conversation' && value.sessionId === ref.sessionId)) ||
    (ref.kind === 'conversation' && (governance.conversationExclusions ?? []).some(value => value.sessionId === ref.sessionId
      && (use === 'automatic' || !value.captureOnly) && ref.seq <= value.throughSeq))
}
