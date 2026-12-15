/** 治理持久数据和外部提案的严格解码。 @module */
import { z } from 'zod'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { AtlasMemoryId, MemoryGovernance, MemoryProposalDraft, MemoryEvidenceRef } from './types.ts'
import type { AtlasMemorySourceId, AtlasMemoryMaterialId, AtlasLearningBatchId, AtlasMemoryProposalId, AtlasMemoryChangeId,
  AtlasMemoryDecisionId } from './types.ts'
import { scopeSchema } from './scope.ts'
import { memoryEntitySuggestionSchema } from './entity-schema.ts'
import { proposedKnowledgeLinkSchema } from './knowledge-links.ts'
const text = z.string().min(1).max(64000).refine(value => value.trim() !== '')
const sessionId = text.transform(value => value as SessionId)
const memoryId = text.transform(value => value as AtlasMemoryId)
const sourceId = text.transform(value => value as AtlasMemorySourceId)
const claim = z.object({ subject: text.max(240), property: text.max(120), value: text.max(480), multiple: z.boolean() }).strict()
/** 可选的事实分类，不影响历史事实的可用性。 */
export const memoryFactTypeSchema = z.enum(['definition', 'conclusion'])
/** 来源身份按原始事件去重，版本提交时重查。 */
export const evidenceRefSchema: z.ZodType<MemoryEvidenceRef> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('conversation'), id: sourceId, version: text, sessionId,
    messageId: text.transform(value => value as MessageId), seq: z.number().int().nonnegative().transform(value => value as SessionSeq) }),
  z.object({ kind: z.literal('material'), id: sourceId, version: text,
    materialId: text.transform(value => value as AtlasMemoryMaterialId) }),
])
/** 后台许可与模型选择，缺省不发送。 */
export const learningSettingsSchema = z.object({ mode: z.enum(['manual', 'review', 'automatic']), paused: z.boolean(),
  conversations: z.boolean(), materials: z.boolean(), model: z.discriminatedUnion('kind', [z.object({ kind: z.literal('current') }),
    z.object({ kind: z.literal('specific'), provider: text, model: text })]) }).strict()
/** 已校验的用户规则文本。 */
export const learningGuidanceSchema = z.string().trim().min(1).max(2400)
const ruleRevision = z.number().int().nonnegative()
const ruleBook = z.object({ active: ruleRevision, versions: z.array(z.object({
  revision: z.number().int().positive(), guidance: learningGuidanceSchema, at: z.number(),
}).strict()) }).strict().refine((value) => {
  const revisions = new Set(value.versions.map(row => row.revision))
  return revisions.size === value.versions.length && (value.active === 0 || revisions.has(value.active))
})
/** 只接受带本批真实引用的有限变更。 */
export const proposalDraftSchema: z.ZodType<MemoryProposalDraft> = z.object({ id: text.transform(value => value as AtlasMemoryProposalId),
  change: z.enum(['create', 'revise', 'support']), targetId: memoryId.optional(), ifVersion: text.optional(),
  kind: z.enum(['original', 'fact', 'profile', 'method']), title: text.max(240), text: text.max(32000), scope: scopeSchema,
  factType: memoryFactTypeSchema.optional(),
  citations: z.array(z.object({ sourceId, quote: text })).min(1).max(32),
  entitySuggestions: z.array(memoryEntitySuggestionSchema).optional(),
  linkSuggestions: z.array(proposedKnowledgeLinkSchema).max(12).optional(),
  effectiveDate: z.iso.date().nullable().optional(),
  endDate: z.iso.date().optional(), claim: claim.optional(),
  reason: text.max(2000) }).strict()
/** 旧文档可以缺少治理字段；存在时完整校验。 */
export const governanceSchema: z.ZodType<MemoryGovernance> = z.object({ policyRevision: z.number().int().nonnegative(),
  exclusionRevision: z.number().int().nonnegative(), learning: learningSettingsSchema, rules: ruleBook.optional(),
  conversationsSince: z.number().nullable(),
  materialsSince: z.number().nullable(), temporarySessions: z.array(sessionId),
  conversationExclusions: z.array(z.object({ sessionId, throughSeq: z.number().int().nonnegative(),
    captureOnly: z.literal(true).optional() })).optional(),
  conversationCursors: z.array(z.object({ sessionId, lastCapturedSeq: z.number().int().nonnegative() })).optional(),
  batches: z.array(z.object({ id: text.transform(value => value as AtlasLearningBatchId), policyRevision: z.number().int().nonnegative(),
    exclusionRevision: z.number().int().nonnegative(), ruleRevision: ruleRevision.optional(),
    sources: z.array(evidenceRefSchema), scope: scopeSchema,
    targets: z.array(z.object({ id: memoryId, version: text })),
    status: z.enum(['waiting', 'running', 'review', 'completed', 'failed', 'cancelled', 'paused']), sessionId: sessionId.optional(),
    screenedOneOff: z.number().int().nonnegative().optional(),
    error: z.string().max(2000).optional(), at: z.number(), updatedAt: z.number() })),
  proposals: z.array(z.object({ id: text.transform(value => value as AtlasMemoryProposalId),
    change: z.enum(['create', 'revise', 'support']), targetId: memoryId.optional(), ifVersion: text.optional(),
    kind: z.enum(['original', 'fact', 'profile', 'method']), title: z.string(), text: z.string(), scope: scopeSchema,
    factType: memoryFactTypeSchema.optional(),
    citations: z.array(z.object({ sourceId, quote: z.string() })),
    entitySuggestions: z.array(memoryEntitySuggestionSchema).optional(),
    linkSuggestions: z.array(proposedKnowledgeLinkSchema).max(12).optional(),
    effectiveDate: z.iso.date().nullable().optional(),
    endDate: z.iso.date().optional(), claim: claim.optional(), reason: z.string(),
    batchId: text.transform(value => value as AtlasLearningBatchId), inputHash: text.optional(),
    decisionId: text.transform(value => value as AtlasMemoryDecisionId).optional(), status: z.enum(['pending', 'accepted',
      'ignored', 'stale']),
    resultId: memoryId.optional(), resultRevision: z.number().int().positive().optional(), at: z.number() })),
  exclusions: z.array(z.object({ sourceId, version: text, at: z.number(), sessionId: sessionId.optional(),
    allVersions: z.boolean().optional() })),
  changes: z.array(z.object({ id: text.transform(value => value as AtlasMemoryChangeId), entryId: memoryId, sourceId: sourceId.optional(),
    revision: z.number().int().positive(), version: text,
    action: z.enum(['create', 'revise', 'scope', 'enable', 'disable', 'forget', 'support']),
    basis: z.enum(['explicit', 'review', 'automatic']), decisionId: text.transform(value => value as AtlasMemoryDecisionId).optional(), at: z.number(),
    undo: z.object({ action: z.enum(['rollback', 'enable', 'disable']), revision: z.number().int().positive().optional() }).optional() })),
})
