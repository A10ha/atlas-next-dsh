/** 实体持久记录、管理命令与来源建议的输入验证。 @module */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntity } from './types.ts'
import type { AtlasMemorySourceId } from './governance-types.ts'
import { scopeSchema } from './scope.ts'
import { memoryTimeFields, validMemoryTimeQuery } from './temporal-query.ts'

const entityId = z.string().min(1).transform(brandString<AtlasEntityId>)
const memoryId = z.string().min(1).transform(brandString<AtlasMemoryId>)
const sourceId = z.string().min(1).transform(brandString<AtlasMemorySourceId>)
const name = z.string().trim().min(1).max(240)
const storedName = z.string().min(1).max(32000).refine(value => value.trim() !== '')
const description = z.string().max(4000)
const revision = z.number().int().positive()

/** 用户可维护的八类实体。 */
export const memoryEntityTypeSchema = z.enum(['person', 'organization', 'project', 'product', 'tool', 'resource', 'concept', 'unclassified'])

/** 向后兼容未分类及缺少独立修订的历史实体。 */
export const memoryEntitySchema: z.ZodType<MemoryEntity> = z.object({
  id: entityId,
  name: z.string().max(32000),
  aliases: z.array(storedName),
  scope: scopeSchema,
  type: memoryEntityTypeSchema.optional(),
  description: description.optional(),
  revision: revision.optional(),
  mergedInto: entityId.optional(),
  removed: z.boolean().optional(),
  independent: z.object({ name: z.boolean(), aliases: z.array(storedName), type: memoryEntityTypeSchema.optional(),
    description: description.optional() }).optional(),
  evidence: z.array(z.object({ memoryId, revision, name: z.boolean(), aliases: z.array(storedName),
    type: memoryEntityTypeSchema.optional(), description: description.optional() })).optional(),
}).refine(value => value.removed === true || value.name.trim() !== '', 'An active entity requires a name')

/** 明确新增实体与来源支撑；稳定 ID 只用于同一次创建读回。 */
export const memoryEntityCreateSchema = z.object({ id: entityId.optional(), name, aliases: z.array(name), scope: scopeSchema,
  type: memoryEntityTypeSchema.optional(), description: description.optional(),
  support: z.object({ memoryId, revision }).strict().optional() }).strict()

/** 实体写操作必须携带当前观察版本，引用与正文修订分别处理。 */
export const memoryEntityCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revise'), id: entityId, ifRevision: revision, name, type: memoryEntityTypeSchema,
    aliases: z.array(name), description }).strict(),
  z.object({ action: z.literal('merge'), id: entityId, targetId: entityId, ifRevision: revision, ifTargetRevision: revision }).strict(),
  z.object({ action: z.literal('undo-merge'), id: entityId, ifRevision: revision }).strict(),
  z.object({ action: z.literal('remove'), id: entityId, ifRevision: revision }).strict(),
  z.object({ action: z.literal('references'), memoryId, ifVersion: z.string().min(1), entities: z.array(entityId) }).strict(),
  z.object({ action: z.literal('forget-related'), id: entityId, ifRevision: revision,
    memories: z.array(z.object({ id: memoryId, version: z.string().min(1) }).strict()) }).strict(),
])

/** 查询在完整范围内筛选；部署拥有每页最大数量。 */
export const memoryEntityQuerySchema = z.object({ scope: scopeSchema, query: z.string().max(32000).optional(),
  type: memoryEntityTypeSchema.optional(), offset: z.number().int().nonnegative().optional(), ...memoryTimeFields,
  limit: z.number().int().positive().optional(), includeMerged: z.boolean().optional() }).strict().refine(validMemoryTimeQuery)

/** 提炼结果只引用本批 Host 来源，不能指定现有实体身份。 */
export const memoryEntitySuggestionSchema = z.object({ key: name, name, type: memoryEntityTypeSchema, aliases: z.array(name),
  description, sourceId, quote: z.string().min(1).max(32000) }).strict()

/** 选择既有对象必须同时提供其观察版本。 */
export const memoryEntitySelectionSchema = z.object({ key: name, entityId: entityId.optional(), ifRevision: revision.optional() }).strict()
  .refine(value => (value.entityId === undefined) === (value.ifRevision === undefined), 'An existing entity requires its observed revision')

/** 拒绝未指定范围、版本或模型路由的分类请求。 */
export const classificationRequestSchema = z.object({ id: entityId, ifRevision: revision, scope: scopeSchema,
  provider: z.string().trim().min(1) }).strict()

/** 仅允许采纳有来源的明确类型。 */
export const classificationSelectionsSchema = z.array(z.object({ id: entityId, ifRevision: revision, scope: scopeSchema,
  memoryId, version: z.string().min(1), stamp: z.string().length(64), type: memoryEntityTypeSchema.exclude(['unclassified']) }).strict()).min(1)
