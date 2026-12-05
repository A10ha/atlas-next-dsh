/** 实体分类、管理命令、分页查询与来源建议的共享类型。 @module */
import type { AtlasEntityId, AtlasMemoryId, MemoryEntity, MemoryScope } from './types.ts'
import type { AtlasMemorySourceId } from './governance-types.ts'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { MemoryResult } from './types.ts'

/** 实体主类型；缺少历史分类时按未分类读取。 */
export type MemoryEntityType = 'person' | 'organization' | 'project' | 'product' | 'tool' | 'resource' | 'concept' | 'unclassified'

/** 用户明确新增的实体，可携稳定身份核对未知写入结果。 */
export interface MemoryEntityCreateRequest {
  id?: AtlasEntityId | undefined
  name: string
  aliases: string[]
  scope: MemoryScope
  type?: MemoryEntityType | undefined
  description?: string | undefined
  support?: { memoryId: AtlasMemoryId; revision: number } | undefined
}

/** 实体操作比较观察版本；引用操作不改变知识正文修订。 */
export type MemoryEntityCommand =
  | { action: 'revise'; id: AtlasEntityId; ifRevision: number; name: string; type: MemoryEntityType; aliases: string[]; description: string }
  | { action: 'merge'; id: AtlasEntityId; targetId: AtlasEntityId; ifRevision: number; ifTargetRevision: number }
  | { action: 'undo-merge'; id: AtlasEntityId; ifRevision: number }
  | { action: 'remove'; id: AtlasEntityId; ifRevision: number }
  | { action: 'references'; memoryId: AtlasMemoryId; ifVersion: string; entities: AtlasEntityId[] }
  | { action: 'forget-related'; id: AtlasEntityId; ifRevision: number; memories: { id: AtlasMemoryId; version: string }[] }

/** 在完整同范围集合中筛选，再按稳定次序分页。 */
export interface MemoryEntityQuery {
  scope: MemoryScope
  /** 关联数量的观测时刻。缺省为当前。 */
  asOf?: number | undefined
  until?: number | undefined
  knownAt?: number | undefined
  query?: string | undefined
  type?: MemoryEntityType | undefined
  offset?: number | undefined
  limit?: number | undefined
  includeMerged?: boolean | undefined
}

/** 单个实体及按当前有效知识计算的关联数量。 */
export interface MemoryEntityPageItem {
  entity: MemoryEntity
  memoryCount: number
  relationCount: number
}

/** 同一领域修订下的实体分页结果。 */
export interface MemoryEntityPage {
  revision: number
  scope: MemoryScope
  items: MemoryEntityPageItem[]
  offset: number
  limit: number
  total: number
  hasMore: boolean
}

/** 来源已由 Host 绑定的实体建议，模型不能指定已有实体身份。 */
export interface MemoryEntitySuggestion {
  key: string
  name: string
  type: MemoryEntityType
  aliases: string[]
  description: string
  sourceId: AtlasMemorySourceId
  quote: string
}

/** 用户选择创建建议对象或绑定已观察到的现有对象；省略建议表示不绑定。 */
export interface MemoryEntitySelection {
  key: string
  entityId?: AtlasEntityId | undefined
  ifRevision?: number | undefined
}

/** 对用户选定范围中的单个未分类实体提出有据建议。 */
export interface EntityClassificationRequest {
  id: AtlasEntityId
  ifRevision: number
  scope: MemoryScope
  provider: string
}

/** 依据来自 Host 当前知识版本，凭据绑定完整的同范围来源集合。 */
export interface EntityClassificationSuggestion {
  id: AtlasEntityId
  ifRevision: number
  scope: MemoryScope
  memoryId: AtlasMemoryId
  version: string
  stamp: string
  type: Exclude<MemoryEntityType, 'unclassified'>
}

/** 当前 Host 生命周期中的分类任务身份。 */
export type AtlasEntityClassificationId = Branded<'AtlasEntityClassificationId'>

/** 用户明确选择的完整范围及模型，同一身份重发只读回原任务。 */
export interface EntityClassificationStart {
  id: AtlasEntityClassificationId
  scope: MemoryScope
  provider: string
}

/** 控制确切任务，不因页面或当前范围变化控制另一任务。 */
export interface EntityClassificationControl {
  id: AtlasEntityClassificationId
  action: 'pause' | 'resume' | 'stop'
}

/** 进程内任务状态；已应用的类型保存在既有实体记录中。 */
export interface EntityClassificationStatus extends EntityClassificationStart {
  revision: number
  state: 'running' | 'pausing' | 'paused' | 'stopping' | 'stopped' | 'completed' | 'failed'
  total: number
  done: number
  applied: number
  skipped: number
  failed: number
  inFlight: number
  startedAt: number
  updatedAt: number
  error: Extract<MemoryResult<never>, { ok: false }>['code'] | null
}
