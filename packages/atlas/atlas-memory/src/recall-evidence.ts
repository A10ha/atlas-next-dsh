/** 从会话快照中读取本轮实际送入模型的记忆，不包含管理查询结果。 @module */
export { canSupportProposal, isActiveMemory, memoryPointKey, methodCaseResults, methodCheckState } from './entry-state.ts'
export { isExcludedMemorySource, memoryContainsSecret } from './source-permissions.ts'
export { bindMemoryClaim, conflictingMemoryFacts } from './fact-conflicts.ts'

/** 只采用来源清单和正文都能核对的记录。
 * @param source 会话记录的来源元数据。
 * @param text 该消息的模型可见正文。
 * @returns 当轮引用的记忆版本及原文；数据缺失或损坏时为空。
 */
export function atlasRecallEvidence(source: unknown, text: string): { id: string; revision: number; text: string }[] {
  if (!source || typeof source !== 'object' || !('kind' in source) || source.kind !== 'atlas-memory' ||
    !('entryIds' in source) || !Array.isArray(source.entryIds) || !source.entryIds.length) return []
  const permitted = new Set(source.entryIds)
  const payload = text.split('\n').find(line => line.startsWith('['))
  if (!payload) return []
  let value: unknown
  try { value = JSON.parse(payload) } catch (_error) { return [] }
  if (!Array.isArray(value)) return []
  const result: { id: string; revision: number; text: string }[] = []
  for (const item of value as readonly unknown[]) {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || !('text' in item) ||
      typeof item.text !== 'string' || !('revision' in item) || typeof item.revision !== 'number' || !Number.isInteger(item.revision)) return []
    if (permitted.has(item.id)) result.push({ id: item.id, text: item.text, revision: item.revision })
  }
  return result
}
