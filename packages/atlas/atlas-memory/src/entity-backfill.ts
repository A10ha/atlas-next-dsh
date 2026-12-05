/** 历史实体补分类读取有效原文，采纳前重新核对完整来源集合。 @module */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { entityRelatedEntries } from './entities.ts'
import { memorySourceId, memorySourceVersion } from './sources.ts'
import { isActiveMemory } from './entry-state.ts'
import { memoryGovernanceOf, memoryContainsSecret, sameMemoryScope, isExcludedMemorySource } from './governance.ts'
import { entityClassificationPrompt, readEntityClassification } from './entity-classification.ts'
import type { MemorySnapshot, EntityClassificationRequest, EntityClassificationSuggestion, MemoryResult,
  MemoryEntry, MemoryEntity, MemoryEvidenceRef } from './types.ts'

type Target = Omit<EntityClassificationRequest, 'provider'>
type Evidence = { entity: MemoryEntity; entries: MemoryEntry[]; signature: string }
type Suggestion = MemoryResult<EntityClassificationSuggestion | null>

/** 建议只对当前服务和仍有效的证据集可采纳。 */
export class EntityBackfill {
  private readonly key = randomBytes(32)
  private readonly running = new Map<string, Promise<Suggestion>>()
  constructor(private readonly limits: { count: number; perSource: number; total: number },
    private readonly materialSourcesCurrent: (refs: readonly MemoryEvidenceRef[]) => boolean) {}

  /** 服务关闭时等待已取消的模型请求释放各自的会话。 @returns 全部在途请求结束。 */
  async settle(): Promise<void> { await Promise.allSettled(this.running.values()) }

  private evidence(state: MemorySnapshot, target: Target): MemoryResult<Evidence> {
    const entity = state.entities.find(item => item.id === target.id)
    if (!entity || entity.removed || !sameMemoryScope(entity.scope, target.scope)) return { ok: false, code: 'not-found' }
    if (entity.mergedInto || (entity.type ?? 'unclassified') !== 'unclassified' ||
      (entity.revision ?? 1) !== target.ifRevision) return { ok: false, code: 'conflict' }
    if (!state.controls.capture) return { ok: false, code: 'capture-disabled' }
    const governance = memoryGovernanceOf(state)
    const blocked = (id: SessionId): boolean => state.controls.sessions[id]?.capture === false ||
      governance.temporarySessions.includes(id) || governance.exclusions.some(item => item.sessionId === id)
    if (target.scope.kind === 'session' && blocked(target.scope.key)) return { ok: false, code: 'permission-denied' }
    const names = [entity.name, ...entity.aliases].map(name => name.trim().normalize('NFKC').toLowerCase()).filter(Boolean)
    const related = new Set(entityRelatedEntries(state, target.id).map(entry => entry.id))
    for (const item of entity.evidence ?? []) if (state.entries.some(entry => entry.id === item.memoryId &&
      entry.revision === item.revision)) related.add(item.memoryId)
    const entries = state.entries.filter((entry) => {
      if (!related.has(entry.id) || !sameMemoryScope(entity.scope, entry.scope) || !isActiveMemory(entry)) return false
      const source = entry.source
      if (source.sessionId && (blocked(source.sessionId) ||
        (!source.refs?.length && governance.conversationExclusions?.some(range => range.sessionId === source.sessionId)))) return false
      if (source.sessionId && !source.refs?.length) {
        const id = memorySourceId('conversation', source.messageId ?? source.sessionId)
        if (governance.exclusions.some(value => value.sourceId === id &&
          (value.allVersions || value.version === memorySourceVersion(source.text)))) return false
      }
      if (!this.materialSourcesCurrent(source.refs ?? [])) return false
      if (source.refs?.some(ref => isExcludedMemorySource(governance, ref) || (ref.kind === 'conversation' && blocked(ref.sessionId)))) return false
      const text = source.text.normalize('NFKC').toLowerCase()
      return names.some(name => text.includes(name)) && !memoryContainsSecret(source.text)
    })
    if (memoryContainsSecret(entity.name) || entries.length > this.limits.count ||
      entries.some(entry => entry.source.text.length > this.limits.perSource) ||
      entries.reduce((sum, entry) => sum + entry.source.text.length, 0) > this.limits.total) return { ok: false, code: 'source-unavailable' }
    const signature = JSON.stringify([entity.id, target.ifRevision, entity.scope, governance.policyRevision,
      governance.exclusionRevision, entries.map(entry => [entry.id, entry.revision, entry.version])])
    return { ok: true, value: { entity, entries, signature } }
  }

  private stamp(signature: string, entry: MemoryEntry): string {
    return createHmac('sha256', this.key).update(JSON.stringify([signature, entry.id, entry.version])).digest('hex')
  }

  /** 对相同在途输入合并请求，返回前重新检查来源。
   * @param current 当前领域快照读取器。
   * @param request 当前实体和已配置的 Flash 路由。
   * @param ask 在隔离、可审计的会话内请求模型。
   * @param deduplicate 是否合并同输入；可单独取消的任务必须关闭合并。
   * @returns 建议、弃权或明确失败。
   */
  async classify(current: () => MemorySnapshot, request: EntityClassificationRequest,
    ask: (prompt: string, entry: MemoryEntry) => Promise<MemoryResult<string>>, deduplicate = true): Promise<Suggestion> {
    const initial = this.evidence(current(), request)
    if (!initial.ok) return initial
    const { entity, entries, signature } = initial.value
    const first = entries[0]
    if (first === undefined) return { ok: true, value: null }
    const key = JSON.stringify([request.provider, signature, deduplicate ? 'shared' : randomUUID()])
    const active = this.running.get(key)
    if (active) return active
    const task = (async (): Promise<Suggestion> => {
      const result = await ask(entityClassificationPrompt(entity.name, entries.map(entry => entry.source.text)), first)
      if (!result.ok) return result
      const latest = this.evidence(current(), request)
      if (!latest.ok || latest.value.signature !== signature) return { ok: false, code: 'conflict' }
      let choice: ReturnType<typeof readEntityClassification>
      try { choice = readEntityClassification(result.value, entries.length) }
      catch (_error) { return { ok: false, code: 'preparation-failed' } }
      if (!choice) return { ok: true, value: null }
      const entry = entries[choice.index] as MemoryEntry
      return { ok: true, value: { id: entity.id, scope: entity.scope, ifRevision: request.ifRevision,
        type: choice.type, memoryId: entry.id, version: entry.version, stamp: this.stamp(signature, entry) } }
    })()
    this.running.set(key, task)
    try { return await task } finally { this.running.delete(key) }
  }

  /** 在同一事务内采纳或改选类型，只修改类型及其来源。
   * @param state 可回滚的写入副本。
   * @param selections 用户确认的建议。
   * @returns 完整提交或冲突。
   */
  apply(state: MemorySnapshot, selections: EntityClassificationSuggestion[]): MemoryResult<boolean> {
    const seen = new Set<string>()
    const first = selections[0]
    if (!first) return { ok: false, code: 'invalid' }
    for (const selection of selections) {
      if (seen.has(selection.id) || !sameMemoryScope(selection.scope, first.scope)) return { ok: false, code: 'invalid' }
      seen.add(selection.id)
      const result = this.evidence(state, selection)
      if (!result.ok) return result
      const { entity, entries, signature } = result.value
      const entry = entries.find(value => value.id === selection.memoryId && value.version === selection.version)
      if (!entry || selection.stamp !== this.stamp(signature, entry)) return { ok: false, code: 'conflict' }
      if (!entity.evidence && !entity.independent) {
        entity.independent = { name: true, aliases: [...entity.aliases], description: entity.description }
      }
      if (entity.independent?.type === 'unclassified') delete entity.independent.type
      const support = entity.evidence?.find(item => item.memoryId === entry.id && item.revision === entry.revision)
      entity.evidence = [...(entity.evidence ?? []).filter(item => item !== support),
        { name: false, aliases: [], ...support, memoryId: entry.id, revision: entry.revision, type: selection.type }]
      entity.type = selection.type
      entity.revision = (entity.revision ?? 1) + 1
    }
    return { ok: true, value: true }
  }
}
