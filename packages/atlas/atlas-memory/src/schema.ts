/** 持久文件、工具输入与远程载荷的验证。 @module */
import { z } from 'zod'
import { scopeSchema } from './scope.ts'
export { scopeSchema } from './scope.ts'
import { governanceSchema, evidenceRefSchema, memoryFactTypeSchema } from './governance-schema.ts'
import { memoryEntitySchema } from './entity-schema.ts'
import { knowledgeLinkSchema } from './knowledge-links.ts'
import { validMemoryPeriod } from './entry-state.ts'
import { memoryInstantSchema } from './temporal-query.ts'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { AtlasMemoryId, AtlasEntityId, AtlasValidationId, AtlasPreparationId, MemorySnapshot } from './types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'

const text = z.string().min(1).max(32000).refine(value => value.trim() !== '')
const memoryId = z.string().min(1).transform(value => value as AtlasMemoryId)
const entityId = z.string().min(1).transform(value => value as AtlasEntityId)
const sessionId = z.string().min(1).transform(value => value as SessionId)
const methodAdoptionSchema = z.object({ revision: z.number().int().positive(), origin: z.enum(['teaching', 'review']),
  at: z.number() })
/** 可恢复的方法配置，旧记录可以没有此字段。 */
export const methodPlanSchema = z.object({ preparationId: text.transform(value => value as AtlasPreparationId), instruction: text,
  purpose: text,
  steps: z.array(text).min(1).max(12), boundaries: z.array(text).max(12), task: text,
  expectedJson: text.refine((value) => { try { JSON.parse(value); return true } catch (_error) { return false } }),
})
/** 独立必要来源快照。 */
export const sourceSchema = z.object({ text: z.string().max(64000),
  label: text,
  sessionId: sessionId.optional(),
  messageId: z.string().min(1).transform(value =>
    value as MessageId).optional(), refs: z.array(evidenceRefSchema).optional() })
const validationSchema = z.object({ id: z.string().transform(value =>
  value as AtlasValidationId),
sessionId,
revision: z.number().int().positive(),
prompt: text,
expected: text,
format: z.literal('json').optional(),
status: z.enum(['running',
  'passed',
  'failed',
  'interrupted']),
output: z.string(),
inputTokens: z.number().nonnegative(),
outputTokens: z.number().nonnegative(),
at: z.number() })
const entrySchema = z.object({ id: memoryId,
  factType: memoryFactTypeSchema.optional(),
  kind: z.enum(['original',
    'fact',
    'profile',
    'method']),
  scope: scopeSchema,
  title: z.string(),
  text: z.string(),
  source: sourceSchema,
  methodPlan: methodPlanSchema.optional(),
  methodAdoption: methodAdoptionSchema.optional(),
  validFrom: z.number().nullable().optional(),
  validUntil: z.number().nullable().optional(),
  revision: z.number().int().positive(),
  version: text,
  seriesId: memoryId.optional(),
  fact: z.object({ subjectId: entityId, property: text.max(120), value: text.max(480), multiple: z.boolean() }).strict().optional(),
  recordedFrom: memoryInstantSchema.optional(),
  observations: z.array(z.object({ title: z.string(), text: z.string(), source: sourceSchema,
    revision: z.number().int().positive(), version: text, validFrom: z.number().nullable().optional(),
    validUntil: z.number().nullable().optional(),
    entities: z.array(entityId), recordedFrom: memoryInstantSchema, recordedUntil: memoryInstantSchema,
    relations: z.array(z.object({ from: entityId, to: entityId, label: text, memoryId, revision: z.number().int().positive().optional() })),
  }).refine(value => value.recordedFrom < value.recordedUntil && validMemoryPeriod(value))).optional(),
  feedbackWithdrawalVersion: text.optional(),
  status: z.enum(['candidate',
    'confirmed',
    'withdrawn',
    'forgotten']),
  enabled: z.boolean(),
  history: z.array(z.object({ revision: z.number().int().positive(),
    text: z.string(),
    source: sourceSchema,
    methodPlan: methodPlanSchema.optional(),
    methodAdoption: methodAdoptionSchema.optional(),
    validFrom: z.number().nullable().optional(),
    validUntil: z.number().nullable().optional(),
    title: z.string().optional(), scope: scopeSchema.optional(),
    at: z.number() })),
  entities: z.array(entityId),
  validations: z.array(validationSchema),
  reusedSessions: z.array(sessionId),
  createdAt: z.number(),
  updatedAt: z.number() }).refine(validMemoryPeriod, 'Memory validity starts before it ends')
/** 可信状态的完整持久解码器。 */
export const snapshotSchema: z.ZodType<MemorySnapshot> = z.object({ revision: z.number().int().nonnegative(),
  answerFeedback: z.array(z.object({ sessionId, messageId: text.transform(value => value as MessageId), version: text,
    rating: z.enum(['positive', 'negative']), state: z.enum(['working', 'ready', 'empty', 'failed', 'paused', 'unconfigured', 'excluded']),
    nativeVersion: text.optional(),
    recalled: z.array(z.object({ id: memoryId, version: text, revision: z.number().int().positive() })).optional(),
    wrongRecall: z.object({ id: memoryId, queryHash: text }).optional(),
    entries: z.array(z.object({ id: memoryId, version: text, revision: z.number().int().positive(), created: z.boolean(),
      autoAdopted: z.literal(true).optional() })) })).optional(),
  entries: z.array(entrySchema),
  entities: z.array(memoryEntitySchema),
  relations: z.array(z.object({ from: entityId,
    to: entityId,
    label: text,
    memoryId, revision: z.number().int().positive().optional() })),
  knowledgeLinks: z.array(knowledgeLinkSchema).optional(),
  governance: governanceSchema.optional(),
  controls: z.object({ recall: z.boolean(),
    capture: z.boolean(),
    sessions: z.record(z.string(),
      z.object({ recall: z.boolean(),
        capture: z.boolean() })) }) })
  .refine(state => new Set(state.entries.map(entry => entry.id)).size === state.entries.length,
    { message: 'Memory entry identities must be unique', path: ['entries'] })
  .refine(state => new Set(state.entities.map(entity => entity.id)).size === state.entities.length,
    { message: 'Memory entity identities must be unique', path: ['entities'] })
  .refine(state => state.knowledgeLinks === undefined ||
    new Set(state.knowledgeLinks.map(link => link.id)).size === state.knowledgeLinks.length,
  { message: 'Memory relation identities must be unique', path: ['knowledgeLinks'] })
/** 只有一个原子状态，不依赖跨表事务。 */
export const memoryDomain = defineDomain({ name: 'atlas_memory',
  version: 3,
  compatibleVersions: [1, 2],
  tables: {},
  global: { schema: snapshotSchema,
    initial: { revision: 0,
      entries: [],
      entities: [],
      relations: [],
      controls: { recall: true,
        capture: true,
        sessions: {} } } satisfies MemorySnapshot } })
/** 用户直接创建需要完整来源。 */
export const createSchema = z.object({ kind: z.enum(['original',
  'fact',
  'profile',
  'method']),
scope: scopeSchema,
title: text.max(240),
text,
source: sourceSchema,
candidate: z.boolean(),
validFrom: z.number().nullable().optional(),
validUntil: z.number().nullable().optional(),
entities: z.array(entityId).optional() }).refine(validMemoryPeriod, 'Memory validity starts before it ends')
/** 操作载荷与 compare-and-set 条件。 */
export const editSchema = z.object({ id: memoryId,
  ifVersion: text,
  action: z.enum(['revise',
    'confirm',
    'withdraw',
    'forget',
    'enable',
    'disable',
    'rollback']),
  text: text.optional(),
  title: text.max(240).optional(),
  scope: scopeSchema.optional(),
  methodPlan: methodPlanSchema.optional(),
  adoptMethod: z.literal(true).optional(),
  source: sourceSchema.optional(),
  entities: z.array(entityId).optional(),
  validFrom: z.number().nullable().optional(),
  validUntil: z.number().nullable().optional(),
  revision: z.number().int().positive().optional() })
/** 对话管理命令与召回查询使用同一严格解码器。 */
export { memoryToolSchema as toolSchema } from './commands.ts'
