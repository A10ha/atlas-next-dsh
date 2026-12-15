/** 关系写入、依据有效性与只读图投影。 @module */
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { scopeSchema } from './scope.ts'
import { resolveMemoryEntityId } from './entities.ts'
import { isActiveMemory, sameMemoryScope } from './entry-state.ts'
import { isExcludedMemorySource, memoryContainsSecret } from './source-permissions.ts'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemoryResult, MemoryScope, MemorySnapshot } from './types.ts'
import type { AtlasMemorySourceId, MemoryLearningBatch, MemoryProposal, MemoryProposalDraft } from './governance-types.ts'
import type { AtlasKnowledgeLinkId, MemoryKnowledgeLink, MemoryKnowledgeLinkCommand, MemoryKnowledgeLinkView,
  MemoryLinkEndpoint, MemoryLinkEvidence, MemoryLinkPredicate, ProposedLinkEndpoint } from './knowledge-link-types.ts'

const string = z.string().trim().min(1)
const revision = z.number().int().positive()
const relationId = string.transform(brandString<AtlasKnowledgeLinkId>)
const memoryId = string.transform(brandString<AtlasMemoryId>)
const entityId = string.transform(brandString<AtlasEntityId>)
/** 图谱和审核使用的固定关系类型。 */
export const knowledgePredicateSchema = z.enum(['belongs-to', 'adopts', 'responsible-for', 'applies-to', 'uses', 'requires', 'replaces'])
const endpoint = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entity'), id: entityId, revision }).strict(),
  z.object({ kind: z.literal('method'), id: memoryId, revision }).strict(),
])
const evidence = z.object({ memoryId, revision, quote: string.max(32000) }).strict()
const linkFields = { scope: scopeSchema, from: endpoint, to: endpoint, predicate: knowledgePredicateSchema, detail: string.max(3000) }
/** 持久关系的完整校验。 */
export const knowledgeLinkSchema = z.object({ ...linkFields, id: relationId, revision, evidence: z.array(evidence).min(1) }).strict()
const commands = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), ...linkFields, id: relationId.optional(), ifRevision: revision.optional(), evidence }).strict(),
  z.object({ action: z.literal('remove'), id: relationId, ifRevision: revision }).strict(),
])
const suggestedEndpoint = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entity'), name: string.max(240) }).strict(),
  z.object({ kind: z.literal('method'), id: memoryId, version: string }).strict(),
  z.object({ kind: z.literal('proposed-method') }).strict(),
])
/** 模型关系候选仅在内容审核事务中解析。 */
export const proposedKnowledgeLinkSchema = z.object({ from: suggestedEndpoint, to: suggestedEndpoint,
  predicate: knowledgePredicateSchema, detail: string.max(3000), sourceId: string.transform(brandString<AtlasMemorySourceId>),
  quote: string.max(32000) }).strict()

function allows(predicate: MemoryLinkPredicate, from: string, to: string): boolean {
  switch (predicate) {
    case 'belongs-to':
    case 'adopts':
    case 'responsible-for': return from === 'entity' && to === 'entity'
    case 'applies-to':
    case 'uses': return from === 'method' && to === 'entity'
    case 'requires':
    case 'replaces': return from === 'method' && to === 'method'
  }
}

function resolveEndpoint(state: MemorySnapshot, value: MemoryLinkEndpoint, scope: MemoryScope, timestamp: number):
{ value: MemoryLinkEndpoint; title: string } | undefined {
  if (value.kind === 'entity') {
    const id = resolveMemoryEntityId(state, value.id)
    const entity = state.entities.find(row => row.id === id && sameMemoryScope(row.scope, scope))
    if (entity === undefined) return undefined
    return { value: { kind: 'entity', id: entity.id, revision: entity.revision ?? 1 }, title: entity.name }
  }
  const entry = state.entries.find(row => row.id === value.id && row.kind === 'method' &&
    row.revision === value.revision && sameMemoryScope(row.scope, scope) && isActiveMemory(row, timestamp))
  return entry === undefined ? undefined : { value, title: entry.title }
}

function proof(state: MemorySnapshot, value: MemoryLinkEvidence, scope: MemoryScope, timestamp: number):
MemoryEntry | undefined {
  const rules = state.governance
  return state.entries.find(entry => entry.id === value.memoryId && entry.revision === value.revision &&
    sameMemoryScope(entry.scope, scope) && isActiveMemory(entry, timestamp) && entry.source.text.includes(value.quote) &&
    (rules === undefined || !(entry.source.refs ?? []).some(ref => isExcludedMemorySource(rules, ref, 'explicit'))))
}

/** 校验端点和依据的当前版本后保存或移除关系。
 * @param state 记忆服务的原子事务副本。
 * @param request 用户确认的命令。
 * @returns 已保存关系，移除成功时为 null。
 */
export function applyKnowledgeLink(state: MemorySnapshot, request: MemoryKnowledgeLinkCommand): MemoryResult<MemoryKnowledgeLink | null> {
  const parsed = commands.safeParse(request)
  if (!parsed.success) return { ok: false, code: 'invalid' }
  const change = parsed.data
  const previous = state.knowledgeLinks?.find(link => link.id === change.id)
  if (change.id !== undefined && (previous === undefined || previous.revision !== change.ifRevision)) {
    return { ok: false, code: 'conflict' }
  }
  if (change.action === 'remove') {
    state.knowledgeLinks = state.knowledgeLinks?.filter(link => link.id !== change.id)
    return { ok: true, value: null }
  }
  if (change.id === undefined && change.ifRevision !== undefined || change.from.id === change.to.id ||
    change.scope.kind === 'project' && (!isAbsolute(change.scope.key) || resolve(change.scope.key) !== change.scope.key) ||
    !allows(change.predicate, change.from.kind, change.to.kind) || memoryContainsSecret(change.detail)) {
    return { ok: false, code: 'invalid' }
  }
  const now = Date.now()
  const from = resolveEndpoint(state, change.from, change.scope, now)
  const to = resolveEndpoint(state, change.to, change.scope, now)
  if (from?.value.id !== change.from.id || from.value.revision !== change.from.revision ||
    to?.value.id !== change.to.id || to.value.revision !== change.to.revision ||
    proof(state, change.evidence, change.scope, now) === undefined) return { ok: false, code: 'conflict' }
  const links = state.knowledgeLinks ??= []
  const duplicate = links.find(link => link.predicate === change.predicate && link.detail === change.detail &&
    sameMemoryScope(link.scope, change.scope) && link.from.id === change.from.id && link.to.id === change.to.id &&
    link.from.revision === from.value.revision && link.to.revision === to.value.revision)
  if (previous !== undefined && duplicate !== undefined && previous.id !== duplicate.id) return { ok: false, code: 'conflict' }
  const old = previous ?? duplicate
  const keepEvidence = old !== undefined && old.detail === change.detail && old.predicate === change.predicate &&
    sameMemoryScope(old.scope, change.scope) && old.from.id === change.from.id && old.to.id === change.to.id
  const support = keepEvidence ? old.evidence.filter(item => proof(state, item, change.scope, now) !== undefined) : []
  if (!support.some(item => item.memoryId === change.evidence.memoryId && item.revision === change.evidence.revision &&
    item.quote === change.evidence.quote)) support.push(change.evidence)
  const value = { id: old?.id ?? brandString<AtlasKnowledgeLinkId>(randomUUID()), scope: change.scope, from: from.value,
    to: to.value, predicate: change.predicate, detail: change.detail, evidence: support, revision: (old?.revision ?? 0) + 1 }
  if (old === undefined) links.push(value)
  else links[links.indexOf(old)] = value
  return { ok: true, value }
}

/** 只投影端点与证据仍可用的关系，保留历史读取先前已有的图谱路径。
 * @param state 当前范围的权威状态。
 * @param scope 图谱读取范围。
 * @param accepted 本请求获准读取的方法和依据。
 * @returns 当前可用、带实际来源的关系。
 */
export function visibleKnowledgeLinks(state: MemorySnapshot, scope: MemoryScope,
  accepted: ReadonlySet<AtlasMemoryId>): MemoryKnowledgeLinkView[] {
  const now = Date.now()
  return (state.knowledgeLinks ?? []).flatMap((link) => {
    if (!sameMemoryScope(link.scope, scope) ||
      [link.from, link.to].some(value => value.kind === 'method' && !accepted.has(value.id))) return []
    const from = resolveEndpoint(state, link.from, scope, now)
    const to = resolveEndpoint(state, link.to, scope, now)
    if (!from || !to || from.value.id === to.value.id) return []
    const sources = link.evidence.flatMap((item) => {
      const entry = accepted.has(item.memoryId) ? proof(state, item, scope, now) : undefined
      return entry === undefined ? [] : [{ ...item, title: entry.title, source: entry.source }]
    })
    return sources.length === 0 ? [] : [{ ...link, from: from.value, to: to.value, fromTitle: from.title,
      toTitle: to.title, evidence: sources }]
  })
}

/** 核验候选的谓词、观察到的目标及准确引文。
 * @param proposal 已由模型选择证据的候选。
 * @param batch 冻结的相关条目。
 * @returns 每个关系的证据与端点选择是否可追溯。
 */
export function supportsProposedLinks(proposal: MemoryProposalDraft,
  batch: MemoryLearningBatch): boolean {
  const named = (value: ProposedLinkEndpoint, quote: string): boolean => {
    if (value.kind === 'proposed-method') return proposal.kind === 'method'
    if (value.kind === 'method') return batch.targets.some(target => target.id === value.id && target.version === value.version)
    return quote.normalize('NFKC').toLocaleLowerCase().includes(value.name.normalize('NFKC').toLocaleLowerCase())
  }
  const kind = (value: ProposedLinkEndpoint): string => value.kind === 'proposed-method' ? 'method' : value.kind
  return (proposal.linkSuggestions ?? []).every(link => allows(link.predicate, kind(link.from), kind(link.to)) &&
    !memoryContainsSecret(link.detail) && proposal.citations.some(c => c.sourceId === link.sourceId && c.quote.includes(link.quote)) &&
    named(link.from, link.quote) && named(link.to, link.quote))
}

/** 将审核者选择的关系和通过审核的知识一同写入。
 * @param state 记忆事务副本。
 * @param proposal 保持原始引文的关系候选。
 * @param entry 该事务保存的证据条目。
 * @param selected 审核者明确选中的候选序号。
 * @param selectedEntities 审核者已明确选中的现有实体。
 * @returns 失败时调用方撤销整个知识事务。
 */
export function acceptKnowledgeLinks(state: MemorySnapshot, proposal: MemoryProposal, entry: MemoryEntry,
  selected: readonly number[], selectedEntities: ReadonlySet<AtlasEntityId>): MemoryResult<boolean> {
  const resolve = (value: ProposedLinkEndpoint): MemoryLinkEndpoint | undefined => {
    if (value.kind === 'proposed-method') return entry.kind === 'method' ? { kind: 'method', id: entry.id, revision: entry.revision } : undefined
    if (value.kind === 'method') {
      const method = state.entries.find(row => row.id === value.id && row.version === value.version && row.kind === 'method' &&
        sameMemoryScope(row.scope, entry.scope))
      return method === undefined ? undefined : { kind: 'method', id: method.id, revision: method.revision }
    }
    const name = value.name.normalize('NFKC').toLocaleLowerCase()
    const candidates = state.entities.filter(row => !row.removed && row.mergedInto === undefined &&
      sameMemoryScope(row.scope, entry.scope) &&
      [row.name, ...row.aliases].some(item => item.normalize('NFKC').toLocaleLowerCase() === name))
    const explicit = candidates.filter(row => selectedEntities.has(row.id) && entry.entities.includes(row.id))
    const matches = explicit.length === 0 ? candidates : explicit
    const entity = matches.length === 1 ? matches[0] : undefined
    return entity === undefined ? undefined : { kind: 'entity', id: entity.id, revision: entity.revision ?? 1 }
  }
  for (const index of new Set(selected)) {
    const link = proposal.linkSuggestions?.[index]
    if (link === undefined || !sameMemoryScope(proposal.scope, entry.scope)) return { ok: false, code: 'invalid' }
    const from = resolve(link.from); const to = resolve(link.to)
    if (from === undefined || to === undefined) return { ok: false, code: 'conflict' }
    const saved = applyKnowledgeLink(state, { action: 'save', scope: entry.scope, from, to,
      predicate: link.predicate, detail: link.detail, evidence: { memoryId: entry.id, revision: entry.revision, quote: link.quote } })
    if (!saved.ok) return saved
  }
  return { ok: true, value: true }
}
