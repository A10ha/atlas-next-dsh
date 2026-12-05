# Atlas personal agent domains

English | [中文](atlas.zh.md)

## Summary

This reference defines the Atlas domain services and ownership of their TypeScript data and Cordis services. Atlas uses native DSH Agents, Sessions, workflows, credentials, settings and storage, which retain their execution and persistence responsibilities. Package references explain operations and limitations; this page owns public types and the service API generated from source.

## Table of Contents

- [Data and service ownership](#ownership)
- [Resource discovery](#resource-discovery)
- [Memory and methods](#memory)
- [Learning and decisions](#learning)
- [Materials and historical records](#workbench)
- [Bots](#channels)
- [Usage monitoring and historical costs](#costs)
- [Provider balances](#balances)
- [Current application recovery](#recovery)
- [Live dashboard](#dashboard)
- [Cordis API](#cordis-surface)
- [Dev Note](#dev-note)

-----

<a id="ownership"></a>
## Data and service ownership

Memory, materials, Bots and historical costs own independent storage schemas. Usage monitoring reads native Session settlements without persisting another ledger. Balance reports are volatile, and recovery coordinates the durable domains. The packages below define returned identities, versions, statuses and rejection results. Session identities still refer to native conversations; they do not turn conversation text into a second Atlas store.

| Service | Package owning operations and limitations | Pure data declarations |
|---|---|---|
| `ctx.atlasMemory` | [atlas-memory](../../packages/atlas/atlas-memory/README.md) | [types.ts](../../packages/atlas/atlas-memory/src/types.ts) |
| `ctx.atlasLearning` | [atlas-learning](../../packages/atlas/atlas-learning/README.md) | [types.ts](../../packages/atlas/atlas-learning/src/types.ts) |
| `ctx.atlasDecision` | [atlas-decision](../../packages/atlas/atlas-decision/README.md) | [types.ts](../../packages/atlas/atlas-decision/src/types.ts) |
| `ctx.atlasApproval` | [atlas-approval](../../packages/atlas/atlas-approval/README.md) | [types.ts](../../packages/atlas/atlas-approval/src/types.ts) |
| `ctx.atlasWorkbench` | [atlas-workbench](../../packages/atlas/atlas-workbench/README.md) | [types.ts](../../packages/atlas/atlas-workbench/src/types.ts) |
| `ctx.atlasChannels` | [atlas-channels](../../packages/atlas/atlas-channels/README.md) | [types.ts](../../packages/atlas/atlas-channels/src/types.ts) |
| `ctx.atlasCosts` | [atlas-costs](../../packages/atlas/atlas-costs/README.md) | [types.ts](../../packages/atlas/atlas-costs/src/types.ts) |
| `ctx.atlasBalances` | [atlas-balances](../../packages/atlas/atlas-balances/README.md) | [types.ts](../../packages/atlas/atlas-balances/src/types.ts) |
| `ctx.atlasDashboard` | [atlas-dashboard](../../packages/atlas/atlas-dashboard/README.md) | [types.ts](../../packages/atlas/atlas-dashboard/src/types.ts) |
| `ctx.atlasRecovery` | [atlas-recovery](../../packages/atlas/atlas-recovery/README.md) | [types.ts](../../packages/atlas/atlas-recovery/src/types.ts) |

Helper record types and field validation remain defined by those declaration files and package storage schemas. Native execution and persistence types belong to [Agent core](core.md), [Session](session.md), [workflow](workflow.md), [credentials](credentials.md) and [storage](storage.md).

-----

<a id="resource-discovery"></a>
## Resource discovery

`ctx.atlasResources` returns the declarations below for local MCP summaries, public catalog pages, frozen Skill previews and recoverable managed packages. The [package reference](../../packages/atlas/atlas-agents/README.md) defines reading, import and recovery semantics.

### `SkillTrashId`

```ts type-equiv
/** 可恢复的受管 Skill 删除记录。 */
type SkillTrashId = Branded<'AtlasSkillTrashId'>
```

### `TrashedSkill`

```ts type-equiv
/** 最近删除只保存原包文件，记录目录编码时间与唯一标识。 */
interface TrashedSkill { id: SkillTrashId; name: string; deletedAt: number }
```

### `McpSourceScan`

```ts type-equiv
/** 本机 MCP 文件扫描只返回来源与摘要，不返回秘密值。 */
interface McpSourceScan {
  sources: {
    path: string
    application: string
    fingerprint: string
    entries: {
      name: string
      transport: 'stdio' | 'streamable-http' | null
      enabled: boolean
      duplicate: boolean
      issue: 'invalid-connection' | 'unsupported-transport' | null
    }[]
    error: 'unreadable' | 'invalid-mcp-document' | 'too-large' | null
  }[]
}
```

### `McpSourceSelection`

```ts type-equiv
/** 已扫描文件必须仍与用户观察到的内容一致，才能读取完整草稿。 */
interface McpSourceSelection { path: string; name: string; fingerprint: string }
```

### `CatalogSourceState`

```ts type-equiv
/** 公开目录的来源与可观察读取状态。 */
interface CatalogSourceState {
  source: 'mcp-registry' | 'clawhub' | 'anthropic'
  state: 'ready' | 'cached' | 'stale' | 'failed'
  fetchedAt: number | null
  error: 'network' | 'rate-limited' | 'invalid-response' | 'too-large' | null
  retryAt: number | null
}
```

### `McpCatalogItem`

```ts type-equiv
/** 官方 MCP 目录中的版本和明确配置方式，不将目录收录视作信任认证。 */
interface McpCatalogItem {
  name: string
  title: string
  description: string
  version: string
  sourceUrl: string
  deprecated: boolean
  connections: { label: string; config: Omit<McpServer, 'id' | 'revision' | 'namespace'> }[]
}
```

### `McpCatalogPage`

```ts type-equiv
/** 目录分页保留上游游标，不宣称已完整抓取。 */
interface McpCatalogPage { items: McpCatalogItem[]; cursor: string | null; source: CatalogSourceState }
```

### `SkillMarketId`

```ts type-equiv
/** Skill 目录条目的可定位身份，下载时仅使用 Host 已观察到的条目。 */
type SkillMarketId = Branded<'AtlasSkillMarketId'>
```

### `SkillMarketItem`

```ts type-equiv
/** Skill 市场元数据与原始来源。 */
interface SkillMarketItem {
  id: SkillMarketId
  source: 'clawhub' | 'anthropic'
  name: string
  title: string
  description: string
  version: string
  sourceUrl: string
}
```

### `SkillMarketPage`

```ts type-equiv
/** 每个 Skill 来源独立报告错误，部分失败不清空其他结果。 */
interface SkillMarketPage { items: SkillMarketItem[]; cursor: string | null; sources: CatalogSourceState[] }
```

### `SkillMarketPreviewId`

```ts type-equiv
/** 已下载并完成原生解析的临时预览身份。 */
type SkillMarketPreviewId = Branded<'AtlasSkillMarketPreviewId'>
```

### `SkillMarketPreview`

```ts type-equiv
/** 远程包固定为本次下载字节，确认导入不再重新下载。 */
interface SkillMarketPreview { id: SkillMarketPreviewId; preview: SkillImportPreview; sourceUrl: string }
```

-----

<a id="memory"></a>
## Memory and methods

`MemoryScope` selects personal, canonical project-directory or exact Session scope. `MemoryEntry.version` is an equality token for edits; a stale token returns the `conflict` branch of `MemoryResult`. Record status and `enabled` are independent. A method requires owner adoption for its current revision or a preserved legacy pass, with no known failed sample check. Editing or rollback invalidates old adoption and sample passes; explicit save-and-adopt records the new decision without fabricating a check. Entity relations carry their supporting memory identity and must stay within the same scope.

Cancellable one-sentence method preparation creates a candidate and `MethodPlan` for review, independent JSON checking and explicit adoption; the [memory package](../../packages/atlas/atlas-memory/README.md) defines operation semantics and limitations.

[governance-types.ts](../../packages/atlas/atlas-memory/src/governance-types.ts) defines optional `MemorySnapshot.governance`, concrete evidence references, pending proposals, exclusions and change receipts. Missing governance resolves to manual learning without historical permission. Policy and exclusion revisions bind frozen batches and invalidate late submissions. Receipt versions authorize only compare-and-set undo; forgetting has no undo receipt. Entity evidence revisions invalidate derived names, aliases and relations when their supporting knowledge changes.

Optional memory embeddings use native settings and credential references. The [memory package](../../packages/atlas/atlas-memory/README.md) defines endpoint validation, fixed-text testing, transmission controls, cancellation, cache invalidation and lexical fallback. Their settings and status types live in [types.ts](../../packages/atlas/atlas-memory/src/types.ts); derived vectors do not change `MemorySnapshot` or its backup format.

### `AtlasEntityId`

```ts type-equiv
/** 用户定义实体的标识。 */
type AtlasEntityId = Branded<'AtlasEntityId'>
```

### `AtlasValidationId`

```ts type-equiv
/** 一次隔离方法验证的标识。 */
type AtlasValidationId = Branded<'AtlasValidationId'>
```

### `AtlasPreparationId`

```ts type-equiv
/** 一次方法配置请求的幂等身份。 */
type AtlasPreparationId = Branded<'AtlasPreparationId'>
```

### `MemoryScope`

```ts type-equiv
/** 数据适用范围；项目使用创建时的绝对工作目录。 */
type MemoryScope = { kind: 'personal' } | { kind: 'project'
  key: string } | { kind: 'session'
    key: SessionId }
```

### `MemoryRevision`

```ts type-equiv
/** 当前版本；旧版本保留来源以便用户审阅和回退。 */
interface MemoryRevision { revision: number
  text: string
  source: MemorySource
  title?: string | undefined
  scope?: MemoryScope | undefined
  methodPlan?: MethodPlan | undefined
  methodAdoption?: MethodAdoption | undefined
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  at: number }
```

### `MethodPlan`

```ts type-equiv
/** 用户可审阅的无工具 JSON 样例；期望值不进入验证模型请求。 */
interface MethodPlan {
  preparationId: AtlasPreparationId
  instruction: string
  purpose: string
  steps: string[]
  boundaries: string[]
  task: string
  expectedJson: string
}
```

### `MethodAdoption`

```ts type-equiv
/** 本人针对确切正文修订的采纳决定，不代表执行或样例验证通过。 */
interface MethodAdoption {
  revision: number
  origin: 'teaching' | 'review'
  at: number
}
```

### `MethodValidation`

```ts type-equiv
/** 方法执行的可观察维护成本，不把没有金额的 token 当作免费。 */
interface MethodValidation {
  id: AtlasValidationId
  sessionId: SessionId
  revision: number
  prompt: string
  expected: string
  format?: 'json' | undefined
  status: 'running' | 'passed' | 'failed' | 'interrupted'
  output: string
  inputTokens: number
  outputTokens: number
  at: number
}
```

### `MemoryEntry`

```ts type-equiv
/** 当前可信记忆；做法须有当前采纳决定或保留的旧版通过记录。 */
interface MemoryEntry {
  id: AtlasMemoryId
  kind: MemoryKind
  scope: MemoryScope
  title: string
  text: string
  source: MemorySource
  methodPlan?: MethodPlan | undefined
  methodAdoption?: MethodAdoption | undefined
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  revision: number
  version: string
  /** 同一事实在不同时段沿用的首条记录身份。 */
  seriesId?: AtlasMemoryId | undefined
  fact?: MemoryFactIdentity | undefined
  recordedFrom?: number | undefined
  observations?: MemoryFactObservation[] | undefined
  feedbackWithdrawalVersion?: string | undefined
  status: 'candidate' | 'confirmed' | 'withdrawn' | 'forgotten'
  enabled: boolean
  history: MemoryRevision[]
  entities: AtlasEntityId[]
  validations: MethodValidation[]
  reusedSessions: SessionId[]
  createdAt: number
  updatedAt: number
}
```

### `MemoryEntity`

```ts type-equiv
/** 具有同一范围的实体与别名。 */
interface MemoryEntity { id: AtlasEntityId
  name: string
  aliases: string[]
  scope: MemoryScope
  type?: MemoryEntityType | undefined
  description?: string | undefined
  revision?: number | undefined
  mergedInto?: AtlasEntityId | undefined
  removed?: boolean | undefined
  independent?: { name: boolean
    aliases: string[]
    type?: MemoryEntityType | undefined
    description?: string | undefined } | undefined
  evidence?: { memoryId: AtlasMemoryId
    revision: number
    name: boolean
    aliases: string[]
    type?: MemoryEntityType | undefined
    description?: string | undefined }[] | undefined }
```

### `MemoryEntityType`

```ts type-equiv
/** 实体主类型；缺少历史分类时按未分类读取。 */
type MemoryEntityType = 'person' | 'organization' | 'project' | 'product' | 'tool' | 'resource' | 'concept' | 'unclassified'
```

### `MemoryEntityCreateRequest`

```ts type-equiv
/** 用户明确新增的实体，可携稳定身份核对未知写入结果。 */
interface MemoryEntityCreateRequest {
  id?: AtlasEntityId | undefined
  name: string
  aliases: string[]
  scope: MemoryScope
  type?: MemoryEntityType | undefined
  description?: string | undefined
  support?: { memoryId: AtlasMemoryId; revision: number } | undefined
}
```

### `EntityClassificationRequest`

```ts type-equiv
/** 对用户选定范围中的单个未分类实体提出有据建议。 */
interface EntityClassificationRequest {
  id: AtlasEntityId
  ifRevision: number
  scope: MemoryScope
  provider: string
}
```

### `EntityClassificationSuggestion`

```ts type-equiv
/** 依据来自 Host 当前知识版本，凭据绑定完整的同范围来源集合。 */
interface EntityClassificationSuggestion {
  id: AtlasEntityId
  ifRevision: number
  scope: MemoryScope
  memoryId: AtlasMemoryId
  version: string
  stamp: string
  type: Exclude<MemoryEntityType, 'unclassified'>
}
```

### `AtlasEntityClassificationId`

```ts type-equiv
/** 当前 Host 生命周期中的分类任务身份。 */
type AtlasEntityClassificationId = Branded<'AtlasEntityClassificationId'>
```

### `EntityClassificationStart`

```ts type-equiv
/** 用户明确选择的完整范围及模型，同一身份重发只读回原任务。 */
interface EntityClassificationStart {
  id: AtlasEntityClassificationId
  scope: MemoryScope
  provider: string
}
```

### `EntityClassificationControl`

```ts type-equiv
/** 控制确切任务，不因页面或当前范围变化控制另一任务。 */
interface EntityClassificationControl {
  id: AtlasEntityClassificationId
  action: 'pause' | 'resume' | 'stop'
}
```

### `EntityClassificationStatus`

```ts type-equiv
/** 进程内任务状态；已应用的类型保存在既有实体记录中。 */
interface EntityClassificationStatus extends EntityClassificationStart {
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
```

### `MemoryEntityCommand`

```ts type-equiv
/** 实体操作比较观察版本；引用操作不改变知识正文修订。 */
type MemoryEntityCommand =
  | { action: 'revise'; id: AtlasEntityId; ifRevision: number; name: string; type: MemoryEntityType; aliases: string[]; description: string }
  | { action: 'merge'; id: AtlasEntityId; targetId: AtlasEntityId; ifRevision: number; ifTargetRevision: number }
  | { action: 'undo-merge'; id: AtlasEntityId; ifRevision: number }
  | { action: 'remove'; id: AtlasEntityId; ifRevision: number }
  | { action: 'references'; memoryId: AtlasMemoryId; ifVersion: string; entities: AtlasEntityId[] }
  | { action: 'forget-related'; id: AtlasEntityId; ifRevision: number; memories: { id: AtlasMemoryId; version: string }[] }
```

### `MemoryEntityQuery`

```ts type-equiv
/** 在完整同范围集合中筛选，再按稳定次序分页。 */
interface MemoryEntityQuery {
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
```

### `MemoryEntityPageItem`

```ts type-equiv
/** 单个实体及按当前有效知识计算的关联数量。 */
interface MemoryEntityPageItem {
  entity: MemoryEntity
  memoryCount: number
  relationCount: number
}
```

### `MemoryEntityPage`

```ts type-equiv
/** 同一领域修订下的实体分页结果。 */
interface MemoryEntityPage {
  revision: number
  scope: MemoryScope
  items: MemoryEntityPageItem[]
  offset: number
  limit: number
  total: number
  hasMore: boolean
}
```

### `MemoryEntitySuggestion`

```ts type-equiv
/** 来源已由 Host 绑定的实体建议，模型不能指定已有实体身份。 */
interface MemoryEntitySuggestion {
  key: string
  name: string
  type: MemoryEntityType
  aliases: string[]
  description: string
  sourceId: AtlasMemorySourceId
  quote: string
}
```

### `MemoryEntitySelection`

```ts type-equiv
/** 用户选择创建建议对象或绑定已观察到的现有对象；省略建议表示不绑定。 */
interface MemoryEntitySelection {
  key: string
  entityId?: AtlasEntityId | undefined
  ifRevision?: number | undefined
}
```

### `MemoryEntityImpact`

```ts type-equiv
/** 实体操作前按当前完整关联集合展示影响，不使用已截断子图。 */
interface MemoryEntityImpact {
  entity: MemoryEntity
  memories: Pick<MemoryEntry, 'id' | 'version' | 'title' | 'status'>[]
}
```

### `MemoryRetrievalStatus`

```ts type-equiv
/** 本地索引就绪不表示全部记录已经向量化。 */
interface MemoryRetrievalStatus {
  state: 'ready' | 'degraded' | 'closed'
  revision: number
  indexedEntries: number
  cachedVectors: number
  error: 'index-unavailable' | null
}
```

### `AtlasEmbeddingIndexId`

```ts type-equiv
/** 当前服务生命周期内的确切向量准备任务身份。 */
type AtlasEmbeddingIndexId = Branded<'AtlasEmbeddingIndexId'>
```

### `MemoryEmbeddingIndexRequest`

```ts type-equiv
/** 仅在观察到的向量配置下准备准确范围，不隐式跨范围。 */
interface MemoryEmbeddingIndexRequest {
  scope: MemoryScope
  ifSettingsRevision: number
}
```

### `MemoryEmbeddingBuildStatus`

```ts type-equiv
/** 显式准备可完成、取消或因配置及权限变化中断。 */
interface MemoryEmbeddingBuildStatus {
  id: AtlasEmbeddingIndexId
  scope: MemoryScope
  settingsRevision: number
  state: 'running' | 'completed' | 'cancelled' | 'interrupted' | 'failed'
  total: number
  prepared: number
  remaining: number
  failedCount: number
  startedAt: number
  updatedAt: number
  error: MemoryEmbeddingFailure | 'configuration-changed' | 'permission-denied' | 'memory-changed' | 'no-progress' | null
}
```

### `MemoryRelation`

```ts type-equiv
/** 关系必须关联可查的记忆证据。 */
interface MemoryRelation { from: AtlasEntityId
  to: AtlasEntityId
  label: string
  memoryId: AtlasMemoryId
  revision?: number | undefined }
```

### `MemoryControls`

```ts type-equiv
/** 控制只改变后续召回与自动候选捕获。 */
interface MemoryControls { recall: boolean
  capture: boolean
  sessions: Record<string, { recall: boolean
    capture: boolean }> }
```

### `AnswerFeedback`

```ts type-equiv
/** 一条显式学习标记及其候选来源关系。 */
interface AnswerFeedback {
  sessionId: SessionId
  messageId: MessageId
  version: string
  rating: 'positive' | 'negative'
  state: 'working' | 'ready' | 'empty' | 'failed' | 'paused' | 'unconfigured' | 'excluded'
  nativeVersion?: string | undefined
  recalled?: { id: AtlasMemoryId; version: string; revision: number }[] | undefined
  wrongRecall?: { id: AtlasMemoryId; queryHash: string } | undefined
  entries: { id: AtlasMemoryId; version: string; revision: number; created: boolean; autoAdopted?: true | undefined }[]
}
```

### `AnswerFeedbackRequest`

```ts type-equiv
/** 版本只比较，清除和重试均针对已观察的标记。 */
interface AnswerFeedbackRequest {
  sessionId: SessionId
  messageId: MessageId
  ifVersion: string | null
  action: 'positive' | 'negative' | 'clear' | 'retry'
  recallId?: AtlasMemoryId | undefined
  /** 当轮依据面板中实际显示的记录版本，直接改选时供 Host 核对。 */
  recallVersion?: string | undefined
}
```

### `MemorySnapshot`

```ts type-equiv
/** 单一原子文档保证修订、来源和实体操作不会部分成功。 */
interface MemorySnapshot { revision: number
  answerFeedback?: AnswerFeedback[] | undefined
  entries: MemoryEntry[]
  entities: MemoryEntity[]
  relations: MemoryRelation[]
  controls: MemoryControls
  governance?: MemoryGovernance | undefined }
```

### `MemoryCreateRequest`

```ts type-equiv
/** 创建显式记忆；模型调用始终创建候选。 */
interface MemoryCreateRequest { kind: MemoryKind
  scope: MemoryScope
  title: string
  text: string
  source: MemorySource
  candidate: boolean
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  entities?: AtlasEntityId[] }
```

### `MemoryEditRequest`

```ts type-equiv
/** 基于用户已经观察的版本执行单项操作。 */
interface MemoryEditRequest {
  id: AtlasMemoryId
  ifVersion: string
  action: 'revise' | 'confirm' | 'withdraw' | 'forget' | 'enable' | 'disable' | 'rollback'
  text?: string
  title?: string
  scope?: MemoryScope
  /** 明确修订生成方案；不提供时正文修订使旧方案失效。 */
  methodPlan?: MethodPlan | undefined
  /** 本人保存新做法正文并明确沿用；旧检查记录不会提升为本次检查。 */
  adoptMethod?: true | undefined
  source?: MemorySource
  entities?: AtlasEntityId[] | undefined
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  revision?: number
}
```

### `MemoryResult`

```ts type-equiv
/** 成功值或可处理的业务拒绝。 */
type MemoryResult<T> = { ok: true
  value: T } | { ok: false
    code: 'not-found' | 'conflict' | 'invalid' | 'validation-required' | 'feedback-required' | 'capture-disabled' |
      'preparation-failed' | 'unsupported-method' | 'cancelled' | 'permission-denied' | 'authorization-required' |
      'source-unavailable' | 'excluded' | 'temporary' | 'policy-changed' }
```

### `MethodCandidateRequest`

```ts type-equiv
/** 从原生正反馈对应的成功回答提炼可编辑的方法候选。 */
interface MethodCandidateRequest { sessionId: SessionId
  messageId: MessageId
  title: string
  text: string
  scope: MemoryScope }
```

### `MethodPrepareRequest`

```ts type-equiv
/** 一句话配置方法；新候选的稳定 ID 可用于未知结果读回。
 * @property id 新建目标或现有方法。
 * @property ifVersion 新建为 null，修订使用观察版本。
 */
interface MethodPrepareRequest {
  id: AtlasMemoryId
  ifVersion: string | null
  preparationId: AtlasPreparationId
  instruction: string
  scope: MemoryScope
  provider: string
  model: string
}
```

### `MethodValidateRequest`

```ts type-equiv
/** 无工具、无历史、无其他记忆的独立模型探针。 */
type MethodValidateRequest = { id: AtlasMemoryId
  ifVersion: string
  provider: string
  model: string } & ({ format: 'json'; sample?: { task: string; expectedJson: string } } | { format?: undefined; prompt: string; expected: string })
```

-----

### Scoped entity projection

The graph filters the complete scoped catalog before applying graph limits. Entity list queries paginate independently of those limits. Entity operations compare observed revisions; merge mappings preserve original reference IDs, and forgetting compares the complete affected knowledge/version set. Legacy entities without type or revision read as unclassified at revision 1. [Memory](../../packages/atlas/atlas-memory/README.md) owns retrieval, evidence support, validity intervals and derived-index behavior.

### `MemoryGraphQuery`

```ts type-equiv
/** 实体图查询只读取一个明确范围，候选须由用户显式纳入。 */
interface MemoryGraphQuery { scope: MemoryScope
  includeCandidates: boolean
  /** 指定事实有效时刻。省略时读取当前关系。 */
  asOf?: number | undefined
  until?: number | undefined
  knownAt?: number | undefined
  compareAt?: number | undefined
  query?: string | undefined
  type?: MemoryEntityType | undefined
  entityId?: AtlasEntityId | undefined }
```

### `MemoryGraphSnapshot`

```ts type-equiv
/** 同一持久修订的只读实体、关系与来源证据；截断不产生推断边。 */
interface MemoryGraphSnapshot {
  revision: number
  scope: MemoryScope
  entities: MemoryEntity[]
  relations: MemoryRelation[]
  entries: MemoryEntry[]
  truncated: boolean
  matchedEntityIds?: AtlasEntityId[] | undefined
  /** 图中事实所属的其他已确认时段，按当前范围和读取上限投影。 */
  timeline?: Pick<MemoryEntry, 'id' | 'seriesId' | 'title' | 'text' | 'source' | 'validFrom' | 'validUntil' | 'createdAt' | 'recordedFrom'>[] | undefined
  /** 两个时点共同查询范围中的事实变化。 */
  comparison?: { before: MemoryEntry[]; after: MemoryEntry[]; missingEvidence: boolean; truncated: boolean } | undefined
}
```

-----

<a id="learning"></a>
## Learning and decisions

`MemoryLearningSettings` selects manual, review or automatic handling and independently authorizes future conversations and notes. `MemoryFrozenBatch` binds evidence and related record versions to one policy/exclusion revision. `MemoryProposal` stays pending until the owning memory service accepts it; missing or stale evidence never implies approval. `LearningStatus` reports active extraction separately from saved permission and automatic admission readiness.

`DecisionRequest` supplies a purpose, fixed question-policy version, complete state and independent Choice questions with abstention. `DecisionResult` is either verified facts with native audit identities or a structured failure. `DecisionAudit` reconstructs a successful request/result pair from a persistent Session. These types confer no resource permission or knowledge authority. The [decision service](../../packages/atlas/atlas-decision/README.md) owns protocol and durability; the [learning service](../../packages/atlas/atlas-learning/README.md) owns background scheduling and business admission.

Host consumers bind `DecisionUseRequest` to the exact purpose and connection revision while applying an audited result. `DecisionUseResult` reports whether that callback was admitted. Configuration revokes old uses immediately and waits for admitted callbacks to settle before returning; it does not describe an already committed change as cancelled. Memory checks current decision permission again in its final mutation.

`ApprovalSelection` chooses off, shadow or automatic semantic review for the current native Session. `ApprovalStatus` distinguishes configured selection, connection readiness and the last added review from actual tool completion. Automatic review only narrows an existing native allow and accepts trusted effects for confined workspace file writes and edits. Native asks, denials, guards and sandbox checks remain authoritative. Restart, fork and plugin reload do not recover automatic permission from audit records.

-----

<a id="workbench"></a>
## Materials and historical records

Materials use numeric versions and compare the caller’s `ifVersion` before writing. Historical flow definitions and run records remain readable for backup compatibility, with no editing or execution API. Current tasks use native Sessions and trajectory.

### `NoteId`

```ts type-equiv
/** 便签标识。 */
type NoteId = Branded<'AtlasNoteId'>
```

### `FlowId`

```ts type-equiv
/** 流程标识。 */
type FlowId = Branded<'AtlasFlowId'>
```

### `FlowRunId`

```ts type-equiv
/** 运行标识。 */
type FlowRunId = Branded<'AtlasFlowRunId'>
```

### `MaterialSource`

```ts type-equiv
/** Host 从原生回答构造的不可变来源快照。 */
interface MaterialSource {
  readonly sessionId: SessionId
  readonly messageId: MessageId
  readonly time: number
  readonly text: string
}
```

### `AtlasNote`

```ts type-equiv
/** 可持久化的便签。 */
interface AtlasNote {
  readonly id: NoteId
  readonly version: number
  readonly title: string
  readonly text: string
  readonly color: 'neutral' | 'yellow' | 'blue' | 'green' | 'pink'
  readonly pinned: boolean
  readonly assets: readonly string[]
  readonly images?: readonly ImageAttachmentRef[]
  readonly source?: MaterialSource
  readonly updatedAt: number
}
```

### `NoteWrite`

```ts type-equiv
/** 待创建或编辑的便签。 */
interface NoteWrite {
  readonly id?: NoteId
  /** 新建冲突副本时保留原素材的图片与来源；普通编辑无需提供。 */
  readonly copyFrom?: NoteId
  readonly ifVersion: number | null
  readonly title: string
  readonly text: string
  readonly color: AtlasNote['color']
  readonly pinned: boolean
  readonly assets: readonly string[]
}
```

### `AtlasFlow`

```ts type-equiv
/** 图定义作为已验证 JSON 保存；审核只针对同一版本。 */
interface AtlasFlow {
  readonly id: FlowId
  readonly version: number
  readonly name: string
  readonly description: string
  readonly document: string
  readonly reviewed: boolean
  readonly updatedAt: number
}
```

### `AtlasFlowRun`

```ts type-equiv
/** 一个流程的持久运行结果。 */
interface AtlasFlowRun {
  readonly id: FlowRunId
  readonly flowId: FlowId
  readonly flowVersion: number
  readonly sessionId: SessionId
  readonly definition: string
  readonly status: 'running' | 'completed' | 'cancelled' | 'error' | 'interrupted'
  readonly startedAt: number
  readonly endedAt?: number | undefined
  readonly output?: string | undefined
  readonly error?: string | undefined
}
```

### `WorkbenchCatalog`

```ts type-equiv
/** 工作台统一读快照。 */
interface WorkbenchCatalog {
  readonly notes: readonly AtlasNote[]
  readonly flows: readonly AtlasFlow[]
  readonly runs: readonly AtlasFlowRun[]
}
```

-----

<a id="channels"></a>
## Bots

Bots identify an IM platform, native execution configuration and desired lifecycle state. `ChannelNodePut.ifRevision` protects edits. Routes select a target Bot from a verified incoming identity; bindings preserve the source Bot, target Bot, platform conversation and native Session identity. Takeover changes a binding’s mode and opens that same native Session. The existing `Channel*` type names and `atlas_channels` storage identity remain stable.

Pausing replies keeps the connection active, cancels current Agent work and records later input for manual handling. Resuming processes new input without replaying paused records. Stop disconnects the platform. Catalog streams expose connection state, authorization progress and credential presence without credential values. QR authorization has explicit expiry and cancellation; confirmed credentials are committed through the native credentials service. Callback platforms remain waiting for validation until a verified callback succeeds. See the [Bot package](../../packages/atlas/atlas-channels/README.md) for platform operations and limitations.

### `ChannelNodeId`

```ts type-equiv
/** 节点身份，限当前 Atlas 数据目录。 */
type ChannelNodeId = Branded<'AtlasChannelNodeId'>
```

### `ChannelRouteId`

```ts type-equiv
/** 路由规则身份。 */
type ChannelRouteId = Branded<'AtlasChannelRouteId'>
```

### `ChannelDeliveryId`

```ts type-equiv
/** 入站消息和投递的稳定身份。 */
type ChannelDeliveryId = Branded<'AtlasChannelDeliveryId'>
```

### `ChannelNode`

```ts type-equiv
/** 节点的用户配置；秘密只保存在 credentials 服务。 */
interface ChannelNode {
  id: ChannelNodeId
  name: string
  platform: ChannelPlatform
  enabled: boolean
  /** 保留用于既有记录；启动恢复依据 enabled 和 desired。 */
  autostart: boolean
  /** 跨应用重启保留的连接和回复意图。 */
  desired: 'running' | 'paused' | 'stopped'
  transport: 'native' | 'abp'
  /** 全局只读时以用户主目录为默认位置；旧配置省略时使用指定工作区。 */
  globalWorkspace?: boolean
  cwd: string
  agentPreset: string
  permissionPreset: string
  provider: string
  model: string
  persona: string
  toolAllow: string[] | null
  apiOrigin: string
  tokenOrigin: string
  appId: string
  publicKey: string
  receiveId: string
  maxInflight: number
  revision: number
}
```

### `ChannelNodePut`

```ts type-equiv
/** 新建或更新节点，revision 用于冲突检查。 */
interface ChannelNodePut {
  node: ChannelNode
  ifRevision: number | null
}
```

### `ChannelRoute`

```ts type-equiv
/** 路由匹配源节点、会话、用户及正则，按优先级选择 Bot。 */
interface ChannelRoute {
  id: ChannelRouteId
  sourceNodeId: ChannelNodeId
  targetNodeId: ChannelNodeId
  priority: number
  conversation: string
  sender: string
  pattern: string
  enabled: boolean
}
```

### `ChannelIncoming`

```ts type-equiv
/** 由协议验证后的入站内容。 */
interface ChannelIncoming {
  messageId: string
  conversation: string
  sender: string
  text: string
  scene: 'private' | 'group' | 'channel' | 'guild-dm'
  target: string
  contextToken: string
  /** 已准入的原生图片；旧记录省略时表示没有图片。 */
  images?: ImageAttachmentRef[]
}
```

### `ChannelBinding`

```ts type-equiv
/** 渠道身份到 DSH 会话的持久映射。 */
interface ChannelBinding {
  key: string
  sourceNodeId: ChannelNodeId
  targetNodeId: ChannelNodeId
  conversation: string
  sessionId: SessionId
  mode: 'bot' | 'desktop'
}
```

### `ChannelDelivery`

```ts type-equiv
/** 仅平台真实成功响应才会进入 delivered；unknown 不自动重放。 */
interface ChannelDelivery {
  id: ChannelDeliveryId
  nodeId: ChannelNodeId
  incoming: ChannelIncoming
  bindingKey: string
  sessionId: SessionId | null
  status: 'received' | 'running' | 'delivering' | 'delivered' | 'desktop' | 'cancelled' | 'failed' | 'unknown'
  response: string
  receipt: string
  error: string
  createdAt: number
  updatedAt: number
  /** 图片回复的逐项发送结果；旧文本投递记录可以省略。 */
  replyParts?: ChannelReplyPart[]
}
```

### `ChannelReplyPart`

```ts type-equiv
/** 一项真实平台回复的状态与回执。 */
type ChannelReplyPart = {
  status: 'pending' | 'sending' | 'delivered' | 'failed' | 'unknown' | 'cancelled'
  receipt: string
  error: string
} & ({ type: 'text' } | { type: 'image'; attachment: ImageAttachmentRef })
```

### `ChannelNodeStatus`

```ts type-equiv
/** 当前连接状态不包含秘密。 */
interface ChannelNodeStatus {
  id: ChannelNodeId
  state: 'stopped' | 'paused' | 'connecting' | 'ready' | 'waiting-auth' | 'waiting-callback' | 'backoff' | 'error'
  inflight: number
  error: string
  callbackPath: string
  abpPath: string
  connected: boolean
}
```

### `ChannelAuthorization`

```ts type-equiv
/** 当前扫码授权操作；二维码及验证码不进入领域存储或普通备份。 */
interface ChannelAuthorization {
  nodeId: ChannelNodeId
  status: 'waiting' | 'scanned' | 'waiting-code' | 'confirmed' | 'expired' | 'cancelled' | 'error'
  qrCodeUrl: string
  qrCodeDataUrl: string
  expiresAt: number
  error: string
}
```

### `ChannelCatalog`

```ts type-equiv
/** 客户端完整目录。 */
interface ChannelCatalog {
  /** 独立于当前绑定和有限投递历史保留的 Bot 会话身份。 */
  sessionIds: SessionId[]
  nodes: ChannelNode[]
  routes: ChannelRoute[]
  bindings: ChannelBinding[]
  deliveries: ChannelDelivery[]
  statuses: ChannelNodeStatus[]
  authorizations: ChannelAuthorization[]
  credentialPresence: Record<string, Record<string, boolean>>
}
```

### `ChannelCredentialsPut`

```ts type-equiv
/** 平台凭据更新；空值不改变，remove 明确移除。 */
interface ChannelCredentialsPut {
  nodeId: ChannelNodeId
  values: Record<string, string>
  remove: string[]
}
```

### `ChannelMutationResult`

```ts type-equiv
/** 操作返回明确的提交结果。 */
interface ChannelMutationResult {
  ok: boolean
  code: string
}
```

-----

<a id="costs"></a>
## Usage monitoring and historical costs

The Atlas composition selects `mode: monitor`. Time-bounded token totals, cache splits, daily trends and provider/model/session groups derive from native persisted settlements; `UsageQuery.interval: hour` also returns local hourly buckets in `UsageReport.hours`; inherited fork events are excluded. The [costs package](../../packages/atlas/atlas-costs/README.md) documents query limits and partial statistics. Ledger mode remains available to existing compositions; monitor mode retains historical backups, accepts versioned reference prices and rejects new budgets and reconciliation writes. `UsageReport.requests` contains each owned settlement with its Session ID, event sequence, time, provider/model, disjoint token buckets and completed/interrupted status; `prices` supplies reference versions for current-rate client estimates, separate from historical billing attempts.

Price versions use integer microcurrency units per million tokens. Each actual attempt retains its request-time price and separate input, cache-read, cache-write and output usage. Reasoning is already included in output. `null` amounts or usage represent unknown values, including interrupted work; they do not mean zero. Budgets compare numeric versions and reserve the user’s explicit estimate for a root Session and its subagents. The estimate does not cap the provider’s final bill.

`UsageReport.prices` contains effective `ReferencePrice` records, including optional synchronized-source metadata and unknown cache categories. Optional `CostLedger.pricing` stores `PricingState` independently of historical `PriceVersion` and `CostAttempt.price` records. `PricingView` combines this persistent state with process-local pending/failure status. `PricingBinding` identifies both the native route and the public catalog route; selected bindings retain the manual version they supersede. See [pricing synchronization](../../packages/atlas/atlas-costs/README.md#use-this-package) for matching, atomic updates, automatic scheduling and cancellation.

### `CostAttemptId`

```ts type-equiv
/** 一个真实模型请求 attempt 的标识。 */
type CostAttemptId = Branded<'AtlasCostAttemptId'>
```

### `PriceWrite`

```ts type-equiv
/** 价格采用每百万 token 的整数微货币单位。 */
interface PriceWrite {
  readonly provider: string
  readonly model: string
  readonly currency: string
  readonly inputMicroPerMillion: number
  readonly cacheReadMicroPerMillion: number
  readonly cacheWriteMicroPerMillion: number
  readonly outputMicroPerMillion: number
}
```

### `PriceVersion`

```ts type-equiv
/** 追加后不可修改的价格版本。 */
interface PriceVersion extends PriceWrite {
  readonly version: number
  readonly createdAt: number
}
```

### `PricingBinding`

```ts type-equiv
/** 一个原生路由对应的明确目录来源。 */
interface PricingBinding {
  readonly provider: string
  readonly model: string
  readonly catalogProvider: string
  readonly catalogModel: string
}
```

### `PricingView`

```ts type-equiv
/** 当前进程的同步状态，不持久化网络请求。 */
interface PricingView {
  readonly state: PricingState
  readonly pending: boolean
  readonly failure: PricingFailure | null
  readonly checkedAt: number | null
}
```

### `CatalogPrice`

```ts type-equiv
/** 可供用户选择的 models.dev 基础文本单价，单位美元/百万 Token。 */
interface CatalogPrice {
  readonly provider: string
  readonly providerName: string
  readonly model: string
  readonly name: string
  readonly input: number
  readonly output: number
  readonly cacheRead: number | null
  readonly cacheWrite: number | null
}
```

### `BudgetWrite`

```ts type-equiv
/** 根会话及其子 Agent 共享的准入策略；预留为用户指定估算。 */
interface BudgetWrite {
  readonly sessionId: SessionId
  readonly ifVersion: number | null
  readonly currency: string
  readonly limitMicro: number
  readonly reserveMicro: number
  readonly enabled: boolean
}
```

### `CostBudget`

```ts type-equiv
/** 当前预算版本。 */
interface CostBudget {
  readonly rootId: SessionId
  readonly version: number
  readonly currency: string
  readonly limitMicro: number
  readonly reserveMicro: number
  readonly enabled: boolean
}
```

### `CostAttempt`

```ts type-equiv
/** 每次实际调用只生成一条记录，价格保留请求时的版本。 */
interface CostAttempt {
  readonly id: CostAttemptId
  readonly sessionId: SessionId | null
  readonly rootId: SessionId | null
  readonly provider: string
  readonly model: string
  readonly purpose: string | null
  readonly startedAt: number
  readonly endedAt: number | null
  readonly price: PriceVersion | null
  readonly currency: string | null
  readonly reservedMicro: number
  readonly amountMicro: number | null
  readonly usage: CostUsage | null
  readonly status: 'pending' | 'settled' | 'unknown' | 'reconciled'
  readonly reconciliation: CostReconciliation | null
}
```

### `CostsCatalog`

```ts type-equiv
/** 客户端可查看原始账目，未知金额永远保留 null。 */
interface CostsCatalog extends CostLedger {
  readonly currencies: readonly {
    readonly currency: string
    readonly amountMicro: number
    readonly reservedMicro: number
  }[]
  readonly unknownCalls: number
}
```

-----

<a id="balances"></a>
## Provider balances

Balance queries use native settings and credentials. Their volatile account reports are separate from durable local costs and shared budgets.

### `BalanceAdapter`

```ts type-equiv
/** 已接入的官方响应格式，可显式用于兼容的供应商路由。 */
type BalanceAdapter = 'deepseek' | 'openrouter'
```

### `BalanceQuery`

```ts type-equiv
/** 查询端点与 DSH 凭据引用；保存配置本身不发送请求。 */
interface BalanceQuery {
  /** 显式选择的响应格式。 */
  adapter: BalanceAdapter
  /** 不含秘密、查询参数或片段的 HTTPS 地址。 */
  endpoint: string
  /** 本机原生凭据服务中的引用，不是密钥值。 */
  credentialRef: string
}
```

### `BalanceValue`

```ts type-equiv
/** 远端货币值按币种展示，绝不与本地用量合计。 */
interface BalanceValue {
  currency: string
  remaining: string
  granted?: string
  toppedUp?: string
  purchased?: string
  used?: string
  available?: boolean
}
```

### `BalanceFailureCode`

```ts type-equiv
/** 失败只返回可本地化的类别，不回传响应正文或请求头。 */
type BalanceFailureCode = 'missing-credential' | 'http' | 'invalid-response' | 'network' | 'timeout' | 'cancelled'
```

### `ProviderBalanceView`

```ts type-equiv
/** 某一路由的查询配置、最近成功值和当前可信状态。 */
interface ProviderBalanceView {
  provider: string
  query: BalanceQuery | null
  status: 'unsupported' | 'unconfigured' | 'idle' | 'loading' | 'success' | 'stale' | 'failed'
  values: BalanceValue[]
  updatedAt: number | null
  checkedAt: number | null
  stale: boolean
  error: BalanceFailureCode | null
  httpStatus: number | null
}
```

### `BalanceCatalog`

```ts type-equiv
/** 原生设置修订与全部路由的余额读回；读取不会发起账户查询。 */
interface BalanceCatalog { revision: number; writable: boolean; providers: ProviderBalanceView[] }
```

### `BalanceConfigureRequest`

```ts type-equiv
/** 基于观察修订写入查询配置；null 重置用户层覆盖。 */
interface BalanceConfigureRequest { provider: string; query: BalanceQuery | null; ifRevision: number }
```

-----

<a id="recovery"></a>
## Current application recovery

Recovery points include current native Sessions, attachments, library records, roles and managed resources. Preview checks exact file identity and settings; restore retains a safety copy and stages replacement for startup. The launcher commits after required plugins activate or rolls back after failed startup. Bots and active automation tasks remain paused; credentials and external file contents stay outside the archive. The [package reference](../../packages/atlas/atlas-recovery/README.md) owns directory policy, limits and exclusions.

The standalone bundle imports Atlas domain archives into compatible targets. If a write is interrupted, the same confirmed archive remains available for a retry. An independent import reports `restartRequired: false` after completing.

### `BackupPreview`

```ts type-equiv
/** 预览与恢复再次读取同一份文档，并核对完整文档摘要。 */
interface BackupPreview {
  readonly digest: string
  readonly createdAt: number
  readonly appVersion: string
  readonly files: number
  readonly bytes: number
  readonly sessions: number
  readonly categories: readonly { readonly name: BackupCategory; readonly files: number; readonly bytes: number }[]
  readonly settings: readonly string[]
  readonly secretsOmitted: readonly string[]
}
```

### `RestoreResult`

```ts type-equiv
/** 整应用恢复等待重启，独立领域导入已完成写入。 */
interface RestoreResult {
  readonly restartRequired: boolean
  readonly safetyBackup: string
}
```

### `BackupPreferences`

```ts type-equiv
/** 用户可调整的本地备份策略；自动清理只针对自动备份。 */
interface BackupPreferences {
  /** Host 电脑上可写的绝对保存路径，不位于被备份的数据子目录。 */
  readonly directory: string
  /** 仅在显式开启后按期限等待空闲备份。 */
  readonly automatic: boolean
  /** 自动备份之间的小时数，允许 1–720。 */
  readonly intervalHours: number
  /** 成功备份后保留的有效自动副本数，允许 1–365。 */
  readonly keepCount: number
}
```

### `BackupRecord`

```ts type-equiv
/** 备份列表不包含个人正文；损坏文件保留并标记，不参与自动清理。 */
interface BackupRecord {
  readonly id: BackupId
  readonly name: string
  readonly createdAt: number
  readonly bytes: number
  readonly kind: 'manual' | 'automatic' | 'safety'
  readonly valid: boolean
}
```

### `RecoveryStatus`

```ts type-equiv
/** 页面可见的实际调度状态；失败与未执行不等同于成功。 */
interface RecoveryStatus {
  readonly maxBackupBytes: number
  readonly preferences: BackupPreferences
  readonly revision: string
  readonly records: readonly BackupRecord[]
  readonly lastBackupAt: number | null
  readonly nextBackupAt: number | null
  readonly automaticState: 'off' | 'scheduled' | 'waiting' | 'failed'
  readonly pendingRestore: boolean
  /** 当前应用的 Atlas 领域服务已就绪，可以下载插件归档。 */
  readonly portableExportAvailable?: boolean
  /** 独立领域导入已保存确认归档，尚未确认全部写入。 */
  readonly pendingImport?: boolean
}
```

<a id="dashboard"></a>
## Live dashboard

The [dashboard service](../../packages/atlas/atlas-dashboard/README.md) aggregates volatile, individually available facts. `revision` orders notifications inside one Host process; `observedAt` records when the aggregate was read, not when a remote service was tested. Native access checks filter Session-specific activity.

### `ModelProbe`

The model check returns the outcome and completion time of the latest provider check. Official DeepSeek API routes use authenticated account availability. Other routes check whether the selected model appears in the provider's directory. Actual conversation requests are recorded separately.

```ts type-equiv
/** 检查结果和完成时间，不包含密钥、余额金额或端点地址。 */
interface ModelProbe {
  result: ModelProbeResult
  checkedAt: number
}
```

### `DashboardFact`

```ts type-equiv
/** 单个来源读取失败不使其他来源失效。 */
type DashboardFact<T> = { available: true; value: T } | { available: false }
```

### `DashboardSnapshot`

```ts type-equiv
/** 一次同步读取的事实；配置变更通过新修订替代旧快照。 */
interface DashboardSnapshot {
  /** 当前进程内的状态通知修订，不是持久化版本。 */
  revision: number
  /** 本次摘要读取时间，不作为远端连接测试时间。 */
  observedAt: number
  /** 仅返回当前调用方可见的会话请求，不保存请求内容。 */
  models: DashboardFact<ModelObservation[]>
  /** 全局召回与连接事实；准备和分类任务保留独立范围。 */
  memory: DashboardFact<{ coverage: { covered: number; total: number } | null; recall: boolean; semanticEnabled: boolean; semanticState: MemoryEmbeddingStatus['state']; semanticError: MemoryEmbeddingStatus['error']; settingsRevision: number; checkedAt: number | null; preparation: MemoryEmbeddingBuildStatus | null; classification: EntityClassificationStatus | null }>
  /** 当前保存模式、进程任务和部署准入条件。 */
  learning: DashboardFact<LearningStatus & { mode: 'manual' | 'review' | 'automatic' }>
  /** 用途和最近记录，不包含端点或凭据引用。 */
  decision: DashboardFact<{ enabled: boolean; state: DecisionStatus['state']; error: DecisionStatus['error']; knowledge: boolean; tool: boolean; active: number; checkedAt: number | null }>
  /** 实际 Agent 连接与历史测试分别计数。 */
  mcp: DashboardFact<{
    enabled: number
    connected: number
    tested: number
    failed: number
    stale: number
    services: McpServiceObservation[]
  }>
  /** 连接与暂停回复分别计数，不包含消息。 */
  bots: DashboardFact<{ configured: number; expected: number; replying: number; connected: number; paused: number; failed: number }>
  /** 已持有的策略和操作状态，不读取备份内容。 */
  backup: DashboardFact<{ automatic: boolean; state: RecoveryStatus['automaticState']; busy: boolean; lastBackupAt: number | null; nextBackupAt: number | null; pendingRestore: boolean }>
  /** 仅包含当前调用者可访问的运行会话。 */
  sessions: DashboardFact<SessionId[]>
}
```

-----

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxatlasapproval--atlasapproval"></a>

### `ctx.atlasApproval` — `AtlasApproval`

原生工具消费者；运行时选择不从历史、fork 或重启恢复。

```ts cordis-catalog
/**
 * 查询当前进程拥有的会话选择；不从历史重建自动批准。
 * @param request 原生会话身份。
 * @returns 会话选择、连接准备度和最近附加审核结果。
 */
@Remote('status') status(request: { sessionId: SessionId }): ApprovalStatus

/**
 * 通过原生命令记录人类选择，持久确认后才替换当前进程状态。
 * @param session 命令所属原生会话，不启动模型请求。
 * @param selection 完整会话选择。
 * @param signal 人类命令取消信号。
 * @returns 失败类别，成功为空；变更立即撤销旧批准，保存失败保持关闭。
 */
configureSession(session: Session, selection: ApprovalSelection, signal: AbortSignal): Promise<ApprovalFailureCode | null>
```

Types: [Session](session.md) · [SessionId](core.md)

Source: [`packages/atlas/atlas-approval/src/index.ts`](../../packages/atlas/atlas-approval/src/index.ts)

<a id="ctxatlasbalances--atlasbalances"></a>

### `ctx.atlasBalances` — `AtlasBalances`

只在明确刷新时访问账户；所有 Remote 均由原生 Gateway 鉴权。

```ts cordis-catalog
/** 读取配置与最近成功值；不会解析秘密或访问外部账户。
 * @returns 原生设置修订与所有已知路由状态。
 */
@Remote('catalog') catalog(): BalanceCatalog

/** 单独保存查询配置；null 重置用户覆盖，金额与预算均不改变。
 * @param request 路由、配置及观察修订。
 * @returns 写入后的权威配置与状态。
 */
@Remote('configure') async configure(request: BalanceConfigureRequest): Promise<BalanceCatalog>

/** 用户明确刷新时才发起 GET；同一路由的并发刷新共用一次请求。
 * @param request 确切供应商路由。
 * @returns 查询完成后状态；取消保留既有查询事实，失败保留过期旧值，首次失败没有金额。
 */
@Remote('refresh') refresh(request: { provider: string }): Promise<BalanceCatalog>

/** 取消进行中的查询，不删除最近成功值。
 * @param request 供应商路由。
 * @returns 是否存在可取消请求。
 */
@Remote('cancel') cancel(request: { provider: string }): boolean
```

Source: [`packages/atlas/atlas-balances/src/index.ts`](../../packages/atlas/atlas-balances/src/index.ts)

<a id="ctxatlaschannels--atlaschannels"></a>

### `ctx.atlasChannels` — `AtlasChannels`

单个渠道域的所有者；Agent 执行事实仍由 DSH Session writer 维护。

```ts cordis-catalog
/** 不读取投递正文的连接计数。
 * @returns 已配置、连接、暂停及失败数量。
 */
activitySummary(): { configured: number; expected: number; replying: number; connected: number; paused: number; failed: number }

/** 读取不含秘密的节点、路由、身份和历史。
 * @returns 当前目录。
 */
@Remote('catalog') catalog(): ChannelCatalog

/** 通过既有 Remote 通道订阅合并的目录快照；关闭迭代器会立即释放订阅。
 * @param signal 订阅生命周期。
 * @returns 包含初始状态及后续变更的快照流。
 */
@Remote({ mode: 'stream' }) followCatalog(signal: AbortSignal): AsyncIterable<ChannelCatalog>

/** 读取投递已经拥有的原生图片，临时平台地址与密钥不进入预览。
 * @param id 投递身份。
 * @param kind 入站图片或回复分项。
 * @param index 入站 images 或完整 replyParts 数组中的索引。
 * @param signal 预览请求生命周期。
 * @returns 图片数据 URL 及显示名称。
 */
@Remote('imagePreview') async imagePreview(id: ChannelDeliveryId, kind: 'incoming' | 'reply', index: number, signal: AbortSignal): Promise<{ dataUrl: string; name: string }>

/** 为已保存的微信 Bot 开始一次扫码授权；不会自动启动消息接收。
 * @param id Bot 身份。
 * @returns 二维码已就绪或明确的失败结果。
 */
@Remote('startAuthorization') startAuthorization(id: ChannelNodeId): Promise<ChannelMutationResult>

/** 停止当前扫码操作；已经提交的凭据保留。
 * @param id Bot 身份。
 * @returns 请求与轮询排空后的结果。
 */
@Remote('cancelAuthorization') cancelAuthorization(id: ChannelNodeId): Promise<ChannelMutationResult>

/** 提交微信平台要求的验证码，不将验证码写入目录或磁盘。
 * @param id Bot 身份。
 * @param code 手机端显示的验证码。
 * @returns 当前操作是否接收验证码。
 */
@Remote('submitAuthorizationCode') submitAuthorizationCode(id: ChannelNodeId, code: string): Promise<ChannelMutationResult>

/** 乐观锁保存节点；修改会先停止旧连接和执行。
 * @param request 节点及已观察版本。
 * @returns 提交结果。
 */
@Remote('putNode') putNode(request: ChannelNodePut): Promise<ChannelMutationResult>

/** 删除已停止节点，不删除其 DSH 会话。
 * @param id 节点。
 * @returns 提交结果。
 */
@Remote('deleteNode') deleteNode(id: ChannelNodeId): Promise<ChannelMutationResult>

/** 启动、暂停回复或停止连接；暂停保留连接并取消正在执行的消息。
 * @param id 节点。
 * @param desired 目标状态。
 * @returns 提交结果。
 */
@Remote('control') control(id: ChannelNodeId, desired: ChannelNode['desired']): Promise<ChannelMutationResult>

/** 写入凭据服务，从不在目录或诊断中返回秘密。
 * @param request 节点及字段。
 * @returns 提交结果。
 */
@Remote('putCredentials') putCredentials(request: ChannelCredentialsPut): Promise<ChannelMutationResult>

/** 仅返回凭据存在与否。
 * @param id 节点。
 * @returns 字段的存在布尔值。
 */
@Remote('credentialStatus') async credentialStatus(id: ChannelNodeId): Promise<Record<string, boolean>>

/** 保存独立路由，目标不可用时依次尝试下一条并回退源 Bot。
 * @param value 路由。
 * @returns 提交结果。
 */
@Remote('putRoute') async putRoute(value: ChannelRoute): Promise<ChannelMutationResult>

/** 删除路由不改变既有 sticky 身份。
 * @param id 路由。
 * @returns 提交结果。
 */
@Remote('deleteRoute') async deleteRoute(id: ChannelRouteId): Promise<ChannelMutationResult>

/** 桌面接管取消 Bot，后续渠道输入仍记录到同一会话但不会自动外发。
 * @param key 身份键。
 * @param mode 控制方。
 * @returns 提交结果。
 */
@Remote('takeover') async takeover(key: string, mode: ChannelBinding['mode']): Promise<ChannelMutationResult>

/** 清理一个渠道身份的历史，不删除其他身份和 DSH 会话。
 * @param key 身份键。
 * @returns 提交结果。
 */
@Remote('clearHistory') async clearHistory(key: string): Promise<ChannelMutationResult>

/** 明确取消一项入站任务并等待 DSH 到达 idle。
 * @param id 投递身份。
 * @returns 提交结果。
 */
@Remote('cancel') async cancel(id: ChannelDeliveryId): Promise<ChannelMutationResult>

/** 使用配置的真实平台服务验证鉴权，不向联系人发消息。
 * @param id 节点。
 * @returns 连接检验结果。
 */
@Remote('testConnection') async testConnection(id: ChannelNodeId): Promise<ChannelMutationResult>

/** 导出不含凭据和临时协议 token 的稳定 JSON。
 * @param presetIdForTarget 可选的角色标识转换，保持源 Bot 配置原样。
 * @returns 领域备份。
 */
exportBackup(presetIdForTarget?: (id: string) => string): string

/** 校验备份但不改变当前状态。
 * @param document JSON 文档。
 * @param forRestore 同时预检空领域或幂等恢复条件。
 */
validateBackup(document: string, forRestore: boolean = false): void

/** 只向空领域恢复，匹配同一归一化数据时重试幂等；所有连接保持停止。
 * @param document 已预览备份。
 * @returns 持久提交后完成。
 */
restoreBackup(document: string): Promise<void>

/** 已鉴权的协议适配器入口；幂等键在执行与确认之前持久化。
 * @param nodeId 源节点。
 * @param raw 规范消息。
 * @returns 持久投递身份，重复输入保留原身份。
 */
async receive(nodeId: ChannelNodeId, raw: ChannelIncoming): Promise<ChannelDeliveryId>
```

Source: [`packages/atlas/atlas-channels/src/index.ts`](../../packages/atlas/atlas-channels/src/index.ts)

<a id="ctxatlascosts--atlascosts"></a>

### `ctx.atlasCosts` — `AtlasCosts`

只读监测与历史账目由本服务拥有，运行事实仍由原生 Session 维护。

```ts cordis-catalog
/** 只读取原生会话结算事实；读取失败与数量上限在返回值中标明。
 * @param request 统计时间范围和日期时区。
 * @param signal 请求取消。
 * @returns 已知 token 用量，包含失败重试和子会话，不重复计算继承前缀。
 */
@Remote('usage') usage(request: UsageQuery, signal: AbortSignal): Promise<UsageReport>

/** 订阅原生会话调用结算的失效通知；初始通知用于读取当前统计。
 * @param signal 订阅生命周期。
 * @returns 合并连续变更后的通知序号。
 */
@Remote({ mode: 'stream' }) async *watchUsage(signal: AbortSignal): AsyncIterable<number>

/**
 * 读取真实调用、历史价格、预算及按币种汇总，不把未知金额计作零。
 * @returns 费用目录与未知调用数量。
 */
@Remote('catalog') catalog(): CostsCatalog

/**
 * 追加参考价格版本；监测按当前单价估算，账本请求保留其历史价格。
 * @param request - 每百万 token 的整数微货币价格。
 * @returns 不可修改的新版本。
 */
@Remote('addPrice') async addPrice(request: PriceWrite): Promise<PriceVersion>

/** 明确开启或关闭定时同步；开启后立即尝试同步。
 * @param request 自动同步偏好。
 * @returns 当前价格同步状态。
 */
@Remote('configurePricing') configurePricing(request: { automatic: boolean }): Promise<PricingView>

/** 读取公开模型目录供用户选择来源，不提交会话或凭据。
 * @param signal 读取生命周期。
 * @returns 有基础文本单价的目录条目。
 */
@Remote('pricingCatalog') pricingCatalog(signal: AbortSignal): Promise<CatalogPrice[]>

/** 按当前目录及美元汇率更新自动价格，显式绑定可替换该路由的手动价格。
 * @param request 可选的原生路由和目录来源。
 * @returns 同步状态；失败保留已有价格。
 */
@Remote('syncPricing') syncPricing(request: { binding?: PricingBinding }): Promise<PricingView>

/** 中止当前同步并等待停止，已成功保存的参考价格保持不变。
 * @returns 取消后的同步状态。
 */
@Remote('cancelPricing') cancelPricing(): Promise<PricingView>

/** 读取会话所属的实际根预算，不推断客户端的父子关系。
 * @param request 当前原生会话。
 * @returns 根身份与现有策略。
 */
@Remote('budget') async budget(request: { sessionId: SessionId }): Promise<{ rootId: SessionId; value: CostBudget | null }>

/**
 * 给根会话设置共享预算；普通 fork 不继承其来源预算。
 * @param request - 任意实际会话、观察版本和显式估算预留。
 * @returns 根会话准入策略。预留不是账单费用上限。
 */
@Remote('setBudget') async setBudget(request: BudgetWrite): Promise<CostBudget>

/**
 * 人类依据账单核对未知费用后才释放预留，不能更改已结算费用。
 * @param request - 未知调用、实际微货币金额、币种与核对说明。
 * @returns 已核对记录；相同请求重试幂等。
 */
@Remote('reconcile') async reconcile(request: { readonly id: CostAttemptId readonly amountMicro: number readonly currency: string readonly note: string }): Promise<CostAttempt>

/**
 * 导出稳定账目 JSON，不包含模型消息或秘密。
 * @returns 版本化费用备份。
 */
exportBackup(): string

/**
 * 验证备份及可选的空域恢复条件。
 * @param document - 费用备份 JSON。
 * @param forRestore - 同时拒绝与当前非空账目冲突的备份。
 */
validateBackup(document: string, forRestore: boolean = false): void

/**
 * 恢复空账目或相同备份；重复恢复幂等。
 * @param document - 费用备份 JSON。
 * @returns 原子替换持久化完成。
 */
async restoreBackup(document: string): Promise<void>
```

Types: [SessionId](core.md)

Source: [`packages/atlas/atlas-costs/src/index.ts`](../../packages/atlas/atlas-costs/src/index.ts)

<a id="ctxatlasdashboard--atlasdashboard"></a>

### `ctx.atlasDashboard` — `AtlasDashboard`

卸载时结束状态流和本服务的模型探测。

```ts cordis-catalog
/** 仅由配置档所有者检查已保存的路由，同一时限内复用结果。
 * @param provider 已选供应商。
 * @param model 已选模型。
 * @returns 连接鉴权或目录结果，不发送生成请求。
 */
@Remote async checkModel(provider: string, model: string): Promise<ModelProbe>

/** 只读取各来源已持有的状态；局部失败显示未知并保留其他来源。
 * @returns 不含密钥、网络端点、正文或备份文件的快照。
 */
@Remote('snapshot') snapshot(): DashboardSnapshot

/** 初始快照后只在状态变化时发布，连续变化合并，关闭立即释放。
 * @param signal 当前订阅生命周期。
 * @returns 当前快照与后续替代快照。
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<DashboardSnapshot>
```

Source: [`packages/atlas/atlas-dashboard/src/index.ts`](../../packages/atlas/atlas-dashboard/src/index.ts)

<a id="ctxatlasdecision--atlasdecision"></a>

### `ctx.atlasDecision` — `AtlasDecision`

服务定义与正式 Jev provider 的原生装配。

```ts cordis-catalog
/**
 * 读取非秘密连接及最近运行状态，不调用远端。
 * @returns 当前配置、原生修订与失败类别。
 */
@Remote('status') status(): DecisionStatus

/**
 * 通过原生设置修订保存连接；不发送真实或合成状态。
 * @param request 完整连接与观察到的修订。
 * @returns 保存后的状态。
 */
@Remote('configure') async configure(request: { value: DecisionSettings; revision: number }): Promise<DecisionStatus>

/**
 * 同步核对当前进程尚未撤销的用途和配置修订，供最终事务拒绝旧准入。
 * @param request 当前用途、原生修订及可选消费者取消信号。
 * @returns 当前许可是否仍有效，不读取历史批准。
 */
canUse(request: DecisionUseRequest): boolean

/**
 * 在当前用途许可内持有完整消费者操作，连接更新或卸载撤销并等待其完成。
 * @param request 绑定的用途、配置修订与消费者生命周期。
 * @param operation 获许可后调用的实际操作；须观察信号，包含最后异步提交。
 * @returns 未接纳时的受控失败，或已接纳操作的实际结果；操作异常原样拒绝。
 */
withUse<T>(request: DecisionUseRequest, operation: (signal: AbortSignal) => Promise<T>): Promise<DecisionUseResult<T>>

/**
 * 只发送固定合成样例，关闭连接和用途时亦可测试；不修改任何开关。
 * @param request 测试身份，供取消及审计关联。
 * @returns 测试后的非秘密状态；本次取消返回 cancelled 标记，不修改全局连接事实。
 */
@Remote('testConnection') async testConnection(request: { id: DecisionId }): Promise<DecisionStatus>

/**
 * 取消确切在途请求，不影响已完成判断或资源权限。
 * @param request 请求身份。
 * @returns 是否找到并取消了在途请求。
 */
@Remote('cancel') cancel(request: { id: DecisionId }): boolean

/**
 * 按连接用途发送独立 Choice 问题；只有输入与结果均已持久审计才返回成功。
 * @param request 消费者冻结的完整状态、问题和策略版本。
 * @param context 原生 Session 与消费者取消信号。
 * @returns 远端事实或受控失败；从不授予批准或知识生效。
 */
evaluate<Q extends DecisionQuestions>(request: DecisionRequest<Q>, context: DecisionContext): Promise<DecisionResult<Q>>

/**
 * 从原生持久 Session 重建唯一成对的成功事实，不信任进程缓存或消费者传入概率。
 * @param request 审计 Session 与确切判断身份。
 * @returns 已持久的请求及成功结果；不成对、重复身份、失败或不可读时为空。
 */
async readAudit(request: { sessionId: SessionId; id: DecisionId }): Promise<DecisionAudit | null>
```

Types: [SessionId](core.md)

Source: [`packages/atlas/atlas-decision/src/index.ts`](../../packages/atlas/atlas-decision/src/index.ts)

<a id="ctxatlaslearning--atlaslearning"></a>

### `ctx.atlasLearning` — `AtlasLearning`

学习服务只安排获准工作，不在恢复或配置读取时重发旧请求。

```ts cordis-catalog
/** 一键标记一个回答，按学习配置安排后台任务。
 * @param request 回答标识、所见版本与操作。
 * @returns 标记落盘或并发冲突。
 */
@Remote('markAnswer') markAnswer(request: AnswerFeedbackRequest): Promise<MemoryResult<boolean>>

/** 查询只反映实际运行和配置，不会启动后台发送。
 * @returns 任务状态及自动准入可用性。
 */
@Remote('status') status(): LearningStatus

/** 只读取运行事实与已保存模式，不扫描完整知识目录。
 * @returns 学习状态和当前模式。
 */
activitySummary(): LearningStatus & { mode: 'manual' | 'review' | 'automatic' }

/** 仅传输进程状态失效通知，初始通知触发一次权威读取。
 * @param signal 当前客户端订阅生命周期。
 * @returns 合并连续变化的通知序号。
 */
@Remote({ mode: 'stream' }) async *watchStatus(signal: AbortSignal): AsyncIterable<number>

/** 用户明确重试一批；旧代次、失效来源和已完成结果不会重新发送。
 * @param request 已保存批次身份。
 * @returns 是否安排了可核验的当前任务。
 */
@Remote('retry') async retry(request: { id: AtlasLearningBatchId }): Promise<boolean>

/** 取消等待和当前发送，保留知识、来源和学习许可；既有失败继续可见。
 * @returns 当前运行快照；取消本身不构成失败，也不会表示知识已提交。
 */
@Remote('cancel') async cancel(): Promise<LearningStatus>
```

Source: [`packages/atlas/atlas-learning/src/index.ts`](../../packages/atlas/atlas-learning/src/index.ts)

<a id="ctxatlasmemory--atlasmemoryservice"></a>

### `ctx.atlasMemory` — `AtlasMemoryService`

一个领域持有持久状态与所有操作，不建立第二个 Agent 执行源。

```ts cordis-catalog
/** 返回与持久状态分离的当前库快照。
* @returns 完整库；正文不自动进入模型。
*/
@Remote('catalog') catalog(): MemorySnapshot & { governance: MemoryGovernance }

/** 只复制已提交的学习配置，不复制知识、来源或批次正文。
 * @returns 独立可读的当前学习策略。
 */
learningPolicy(): MemoryLearningSettings

/** 学习许可及暂停的原子设置。
 * @param request 观察代次与设置。
 * @returns 最新治理状态。
 */
@Remote('learningSettings') learningSettings(request: { ifPolicyRevision: number; value: MemoryLearningSettings }): Promise<MemoryResult<MemoryGovernance>>

/** 临时会话禁读禁学。
 * @param request 会话、开关与观察策略代次。
 * @returns 最新治理状态。
 */
@Remote('temporarySession') async temporarySession(request: { sessionId: SessionId temporary: boolean ifPolicyRevision: number }): Promise<MemoryResult<MemoryGovernance>>

/** 冻结获准来源，调用方须先持久记录完整模型输入。
 * @param request 来源地址。
 * @returns 原子批次及原文。
 */
freezeBatch(request: MemoryFreezeRequest): Promise<MemoryResult<MemoryFrozenBatch>>

/** 只读恢复游标后的获准本人消息，调用方决定何时冻结或发送。
 * @param sessionId 原生会话。
 * @param beforeSeq 不包含的恢复水位，缺省不限制。
 * @returns 有界消息标识。
 */
async pendingConversationSources(sessionId: SessionId, beforeSeq: number = Infinity): Promise<MessageId[]>

/** 同一批次的原子提案提交。
 * @param request 本批提案。
 * @returns 已持久候选。
 */
submitProposals(request: { batchId: AtlasLearningBatchId; proposals: MemoryProposalDraft[] }): Promise<MemoryResult<MemoryProposal[]>>

/** 人工审核提案。
 * @param request 观察代次及操作。
 * @returns 提案当前状态。
 */
@Remote('reviewProposal') reviewProposal(request: MemoryReviewRequest): Promise<MemoryResult<MemoryProposal>>

/** 自动准入必须核对独立审计。
 * @param request 提案及持久决策身份。
 * @returns 准入或保守拒绝。
 */
admitProposal(request: { id: AtlasMemoryProposalId decisionId: AtlasMemoryDecisionId ifPolicyRevision: number ifExclusionRevision: number }): Promise<MemoryResult<MemoryProposal>>

/** 批次状态不代表知识已生效。
 * @param request 确切批次状态。
 * @returns 持久批次。
 */
setBatchState(request: { id: AtlasLearningBatchId status: MemoryLearningBatch['status'] sessionId?: SessionId error?: string }): Promise<MemoryResult<MemoryLearningBatch>>

/** 安装唯一素材拥有者。
 * @param resolver 权威当前读回。
 * @returns 释放函数。
 */
registerMaterialResolver(resolver: MemoryMaterialResolver): () => void

/** 安装唯一决策审计读取器。
 * @param verifier 权威审计读回。
 * @returns 释放函数。
 */
registerAdmissionVerifier(verifier: MemoryAdmissionVerifier): () => void

/** 订阅已提交修订，初始通知读取当前库。
 * @param signal 生命周期。
 * @returns 合并后的修订号。
 */
@Remote({ mode: 'stream' }) async *watchCatalog(signal: AbortSignal): AsyncIterable<number>

/** 读取向量化连接及最近测试状态，不发起模型请求。
 * @returns 原生设置修订、脱敏配置与内存索引状态。
 */
@Remote('embeddingStatus') embeddingStatus(): MemoryEmbeddingStatus

/** 读取召回配置、连接事实和确切范围的本地缓存覆盖。
 * @param scope 仪表盘获准展示的范围，默认个人。
 * @returns 当前召回开关及脱敏连接状态。
 */
activitySummary(scope: MemoryScope = { kind: 'personal' }): { coverage: { covered: number; total: number } | null; recall: boolean; semanticEnabled: boolean; semanticState: MemoryEmbeddingStatus['state']; semanticError: MemoryEmbeddingStatus['error']; settingsRevision: number; checkedAt: number | null }

/** 保存向量连接；已启用时在后台发送固定检查样本。
 * @param request 完整配置与观察修订。
 * @returns 保存后的状态；缺少服务、无效值或修订冲突时拒绝。
 */
@Remote('configureEmbedding') configureEmbedding(request: MemoryEmbeddingConfigureRequest): Promise<MemoryEmbeddingStatus>

/** 向已保存端点发送固定文本，失败仅返回本地化类别。
 * @returns 测试连接快照；取消单独返回本次 cancelled 标记，共享连接事实保持不变。
 */
@Remote('testEmbedding') testEmbedding(): Promise<MemoryEmbeddingStatus>

/** 取消进行中的向量请求，不取消聊天供应商请求。
 * @returns 是否存在可取消的向量请求。
 */
@Remote('cancelEmbedding') cancelEmbedding(): boolean

/** 显式准备当前范围，不阻塞对话，也不自动跨范围发送知识。
 * @param request 准确范围及观察到的向量配置修订。
 * @returns 已开始任务或明确的配置、范围及许可拒绝。
 */
@Remote('startEmbeddingIndex') startEmbeddingIndex(request: MemoryEmbeddingIndexRequest): MemoryResult<MemoryEmbeddingBuildStatus>

/** 读取最近显式任务，读取本身不会开始准备。
 * @returns 没有运行器或尚未开始时为空，否则为独立进度快照。
 */
@Remote('embeddingIndexStatus') embeddingIndexStatus(): MemoryEmbeddingBuildStatus | null

/** 取消确切准备任务，保留已验证的缓存供后续继续。
 * @param request 当前任务标识。
 * @returns 终态或身份／运行器不可用的拒绝。
 */
@Remote('cancelEmbeddingIndex') cancelEmbeddingIndex(request: { id: AtlasEmbeddingIndexId }): MemoryResult<MemoryEmbeddingBuildStatus>

/** 只推送小型任务状态，不重复读取或传输整份知识目录。
 * @param signal 浏览器订阅的取消信号。
 * @returns 每次变化后的任务快照，实例释放后结束。
 */
@Remote({ mode: 'stream' }) async *watchEmbeddingIndex(signal: AbortSignal): AsyncIterable<MemoryEmbeddingBuildStatus | null>

/** 读取单一范围与修订的图证据，失效内容不会进入返回值。
 * @param request 范围与候选显示选择。
 * @returns 有界投影或输入错误。
 */
@Remote('graph') graph(request: MemoryGraphQuery): MemoryResult<MemoryGraphSnapshot>

/** 以词法搜索查询用户可管理的库。
* @param request 检索词与可选范围。
* @returns 当前匹配项。
*/
@Remote('search') search(request: { query: string; scope?: MemoryScope }): MemoryEntry[]

/** 显式保存原文与适用范围；本人教学直接记住，系统整理保留候选。
* @param request 创建值。
* @returns 持久条目。
*/
@Remote('create') create(request: MemoryCreateRequest): Promise<MemoryResult<MemoryEntry>>

/** 修订、撤回、遗忘或回退时原子检查观察版本。
* @param request 操作与前置版本。
* @returns 持久新值或业务冲突。
*/
@Remote('edit') edit(request: MemoryEditRequest): Promise<MemoryResult<MemoryEntry>>

/** 保存召回与捕获开关，带完整快照 compare-and-set。
* 布尔字段由原生 Remote 解码器校验；领域负责版本和恢复水位。
* @param request 当前库版本及控制值。
* @returns 持久控制值。
*/
@Remote('controls') async controls(request: { ifRevision: number; value: MemoryControls }): Promise<MemoryResult<MemoryControls>>

/** 添加范围内独立实体；同名不会隐式合并。
* @param request 类型、名称、别名及可选的准确支撑。
* @returns 已持久实体或输入拒绝。
*/
@Remote('entity') entity(request: MemoryEntityCreateRequest): Promise<MemoryResult<MemoryEntity>>

/** 使用已配置的 Flash 路由，对当前范围的历史实体提出分类建议。
 * @param request 实体身份、观察版本、范围及供应商。
 * @returns 带有版本化依据的建议，证据不足时为空。
 */
@Remote('classifyEntity') async classifyEntity(request: EntityClassificationRequest): Promise<MemoryResult<EntityClassificationSuggestion | null>>

/** 对准确范围启动一次持续分类，有依据的结果自动按原版本应用。
 * @param request 稳定任务身份、范围和模型供应商。
 * @returns 已接收的任务状态，重复身份只读回。
 */
@Remote('startEntityClassification') startEntityClassification(request: EntityClassificationStart): MemoryResult<EntityClassificationStatus>

/** 读取最近任务，不启动推理或重复读取知识目录。
 * @returns 最近进度或空值。
 */
@Remote('entityClassificationStatus') entityClassificationStatus(): EntityClassificationStatus | null

/** 暂停或停止会取消并等待在途请求，已提交分类保留。
 * @param request 确切任务身份与暂停、继续或停止动作。
 * @returns 可核对的状态或身份冲突。
 */
@Remote('controlEntityClassification') controlEntityClassification(request: EntityClassificationControl): Promise<MemoryResult<EntityClassificationStatus>>

/** 分类内部模型会话由同一任务统一计数。
 * @param id 原生会话身份。
 * @returns 是否为当前分类任务拥有的模型会话。
 */
isEntityClassificationSession(id: SessionId): boolean

/** 页面切换或断开不终止任务，订阅重新连接后返回权威进度。
 * @param signal 当前订阅生命周期。
 * @returns 当前及后续小型任务状态。
 */
@Remote({ mode: 'stream' }) async *watchEntityClassification(signal: AbortSignal): AsyncIterable<EntityClassificationStatus | null>

/** 批量确认当前分类依据，并允许逐项改选类型。
 * @param selections 用户确认的实体、原文版本及类型。
 * @returns 任一建议过期时整批不提交。
 */
@Remote('applyEntityTypes') applyEntityTypes(selections: EntityClassificationSuggestion[]): Promise<MemoryResult<boolean>>

/** 在完整范围中筛选后分页读取实体。
 * @param request 名称、类型、范围及页位置。
 * @returns 同修订的真实实体页及关联数量。
 */
@Remote('queryEntities') queryEntities(request: MemoryEntityQuery): MemoryResult<MemoryEntityPage>

/** 用完整当前集合预览对象遗忘的影响，不依赖图上限。
 * @param request 明确实体标识。
 * @returns 当前实体与全部关联知识的版本清单。
 */
@Remote('entityImpact') entityImpact(request: { id: AtlasEntityId }): MemoryResult<MemoryEntityImpact>

/** 在单个领域事务中维护实体身份或当前引用。
 * @param request 闭合操作及观察版本。
 * @returns 已提交结果，冲突保留原状态。
 */
@Remote('entityCommand') entityCommand(request: MemoryEntityCommand): Promise<MemoryResult<boolean>>

/** 读取本地检索覆盖与失败状态，不发送向量请求。
 * @returns 当前派生索引状态。
 */
@Remote('retrievalStatus') retrievalStatus(): MemoryRetrievalStatus

/** 根据当前权威库重建本地检索数据，不调用外部模型。
 * @returns 重建后的实际状态。
 */
@Remote('rebuildIndex') async rebuildIndex(): Promise<MemoryRetrievalStatus>

/** 只有同范围实体和有效记忆才能形成证据关系。
* @param request 关系两端与证据。
* @returns 持久关系。
*/
@Remote('relate') relate(request: MemoryRelation): Promise<MemoryResult<MemoryRelation>>

/** 记录回答学习与召回反馈，提交时核对评分、依据及现有知识。
 * @param request 回答地址和已观察的反馈版本。
 * @param model 当前学习配置选定的路由。
 * @returns 动作持久化结果。
 */
markAnswer(request: AnswerFeedbackRequest, model: { provider: string; model: string }): Promise<MemoryResult<boolean>>

/** 正反馈回答的必要原文生成方法草稿，不把评分自动提升为规则。
* @param request 原生反馈地址与提炼后的草稿。
* @returns 等待验证和采纳的候选。
*/
@Remote('methodCandidate') async methodCandidate(request: MethodCandidateRequest): Promise<MemoryResult<MemoryEntry>>

/** 将一句话转换成持久候选；生成模型没有执行或采纳权限。
 * @param request 用户描述、目标版本与明确选择的模型。
 * @returns 可审阅的候选或明确业务失败。
 */
@Remote('prepareMethod') prepareMethod(request: MethodPrepareRequest): Promise<MemoryResult<MemoryEntry>>

/** 取消确切配置请求，保留已保存的其他候选。
 * @param request 配置请求标识。
 * @returns 是否找到活动配置；找到时等待模型及提交写入结束后返回。
 */
@Remote('cancelPreparation') async cancelPreparation(request: { preparationId: AtlasPreparationId }): Promise<boolean>

/** 在独立无工具 Session 中执行用户指定探针，结果不自动采纳。
* @param request 方法版本、任务和独立断言。
* @returns 验证记录及全部可观察用量。
*/
@Remote('validate') async validate(request: MethodValidateRequest): Promise<MemoryResult<MemoryEntry>>

/** 取消确切验证，不影响同方法的其他运行。
* @param request 验证标识。
* @returns 是否找到了活动运行。
*/
@Remote('cancelValidation') cancelValidation(request: { id: AtlasValidationId }): boolean

/** 导出独立领域数据，不包含原生会话、凭据或环境变量。
* @returns 按对象键排序的完整 JSON 文档。
*/
exportBackup(): string

/** 在实际写入前检查备份版本及全部持久字段。
* @param document - 待导入 JSON。
* @param forRestore - 为 true 时同时预检空库或数据相同的恢复前提。
* @throws 文档无效或格式不受支持时拒绝。
*/
validateBackup(document: string, forRestore: boolean = false): void

/** 只在全新领域恢复；相同备份重试不重复写入。
* @param document - 已检查的独立领域备份。
* @returns 完成持久写入或确认相同数据后的结果。
*/
restoreBackup(document: string): Promise<void>
```

Types: [MessageId](llm-streaming.md) · [SessionId](core.md)

Source: [`packages/atlas/atlas-memory/src/index.ts`](../../packages/atlas/atlas-memory/src/index.ts)

<a id="ctxatlaspurge--atlaspurge"></a>

### `ctx.atlasPurge` — `AtlasPurge`

当前会话的模式记录、局部指令和原生权限恢复。

```ts cordis-catalog
/**
 * 由源码预设记录资格；用户同名角色不会获得隐式提权。
 * @param agent 当前预设里的 Agent。
 * @param owner 预设作用域。
 * @param fresh 是否为明确选择该预设的新会话。
 */
bindAgent(agent: Agent, owner: Context, fresh: boolean): void

/**
 * 开启空闲会话的模式，先保存恢复值；失败时恢复权限或保留可见的开启记录。
 * @param agent 用户选择的当前 Agent。
 */
enable(agent: Agent): void

/**
 * 恢复进入前的精确权限，成功后才提交关闭并撤销局部指令。
 * @param agent 用户退出或正在释放的 Agent。
 * @returns 权限和局部指令均已恢复。
 */
async disable(agent: Agent): Promise<void>
```

Types: [Agent](core.md)

Source: [`packages/atlas/atlas-agents/src/purge.ts`](../../packages/atlas/atlas-agents/src/purge.ts)

<a id="ctxatlasrecovery--atlasrecovery"></a>

### `ctx.atlasRecovery` — `AtlasRecovery`

备份在持久化检查点读取；恢复只暂存，由启动准备模块切换并验证启动。

```ts cordis-catalog
/**
 * 读取缓存的备份策略、运行状态及待恢复标记，不列出备份记录。
 * @returns 不含备份文件及正文的轻量状态。
 */
activitySummary(): { automatic: boolean; state: RecoveryStatus['automaticState']; busy: boolean; lastBackupAt: number | null; nextBackupAt: number | null; pendingRestore: boolean }

/** 读取恢复点目录。
 * @returns 当前备份记录与策略；目录读取失败明确拒绝。
 */
@Remote('status') status(): RecoveryStatus

/**
 * 校验目录和修订后保存自动策略，不移动或删除旧目录中的备份。
 * @param request 完整策略及页面读取的修订。
 * @returns 持久化后的最新状态。
 */
@Remote('configure') configure(request: { readonly preferences: BackupPreferences; readonly revision: string }): Promise<RecoveryStatus>

/**
 * 创建并保留手动恢复点。
 * @returns 已提交的本地备份记录；失败不会返回成功记录。
 */
@Remote('createBackup') createBackup(): Promise<BackupRecord>

/**
 * 下载已有备份；不创建第二份文件。
 * @param id 当前目录的记录标识。
 * @returns 完整备份文档。
 */
@Remote('download') download(id: BackupId): string

/**
 * 导出可导入原版 DSH 的 Atlas 领域归档。
 * @returns 校验后的归档文档，供用户下载。
 */
@Remote('exportPluginData') exportPluginData(): Promise<string>

/**
 * 检查选中的应用快照或独立归档，不修改目标数据。
 * @param request 目录记录或上传文件；两者均省略时检查未完成的独立导入。
 * @returns 用于独立确认的完整文件摘要。
 */
@Remote('preview') preview(request: { readonly id?: BackupId; readonly document?: string }): BackupPreview

/**
 * 保留安全备份，暂存整应用恢复或完成独立领域导入。
 * @param request 精确预览的文件或记录及摘要；续办可只提供摘要。
 * @returns 重启要求和安全备份名称；冲突不覆盖现有领域，部分导入保留同一归档供续办。
 */
@Remote('restore') restore(request: { readonly id?: BackupId; readonly document?: string; readonly expectedDigest: string }): Promise<RestoreResult>

/**
 * 取消尚未执行的恢复，保留已生成的安全备份。
 * @returns 取消后的状态；已经开始切换的数据不能通过此方法取消。
 */
@Remote('cancelRestore') cancelRestore(): RecoveryStatus
```

Source: [`packages/atlas/atlas-recovery/src/index.ts`](../../packages/atlas/atlas-recovery/src/index.ts)

<a id="ctxatlasresources--atlasresources"></a>

### `ctx.atlasResources` — `AtlasResources`

资源定义只保存普通配置；连接句柄和凭据始终留在 Host。

```ts cordis-catalog
/** 当前注册表能否同时限制目录和技能正文。
 * @returns 支持全局和作用域规则时为真。
 */
hasSkillPolicy(): boolean

/** 检查宿主能否同时限制 MCP 工具声明、资源目录与调用。
 * @returns 支持角色级 MCP 限制时为真。
 */
hasMcpRolePolicy(): boolean

/**
 * 订阅当前资源变化。
 * @param listener 仅作失效通知的回调。
 * @returns 取消订阅。
 */
observe(listener: () => void): () => void

/**
 * 读取当前来源、技能与连接状态。
 * @param cwd 可选项目工作目录。
 * @returns 不含秘密的管理清单，包含受管候选与全局胜出技能；有效来源按原生注册表的胜出文件判断，完整性要求两次发现均完成。
 */
@Remote('catalog') async catalog(cwd?: string): Promise<ResourceCatalog>

/**
 * 改变技能的全局使用状态。
 * @param request 技能名与目标状态。
 * @returns 保存完成。
 */
@Remote('setSkillEnabled') setSkillEnabled(request: { name: string; enabled: boolean }): Promise<void>

/**
 * 管理额外技能来源，不移动外部文件。
 * @param directories 绝对目录列表。
 * @returns 目录监视更新完成。
 */
@Remote('setDirectories') setDirectories(directories: string[]): Promise<void>

/**
 * 读取当前管理目录中发现的技能内容。
 * @param path 已发现的技能文件路径。
 * @param cwd 项目目录。
 * @returns 原始 Markdown。
 */
@Remote('readSkill') async readSkill(path: string, cwd?: string): Promise<string>

/**
 * 原子保存受管技能；格式验证复用现有提供方。
 * @param request 名称、Markdown 和观察到的原文。
 * @returns 保存的技能名。
 */
@Remote('saveSkill') saveSkill(request: { name: string; document: string; previous: string | null }): Promise<string>

/**
 * 暂存并解析本地技能文件夹或 ZIP，返回前释放全部暂存文件，不发布技能或执行脚本。
 * @param path 本地技能根目录或 ZIP 文件路径；无效来源以 skill-import-invalid 失败。
 * @returns 原始正文、文件清单、内容指纹和同名受管目标是否存在；正文无效时以 invalid-skill 失败。
 */
@Remote('previewSkillImport') async previewSkillImport(path: string): Promise<SkillImportPreview>

/**
 * 导入完整本地技能文件夹或 ZIP，不执行安装脚本；成功发布后刷新技能目录，失败释放暂存文件。
 * @param path 技能根目录或 ZIP 文件路径；无效来源以 skill-import-invalid、正文无效以 invalid-skill 失败。
 * @param expectedFingerprint 提供时必须与本次暂存内容相同，否则以 conflict 失败；省略时直接导入本次内容。
 * @returns 导入后的名称；已有同名受管目标以 skill-exists 失败，不覆盖已有内容。
 */
@Remote('importSkill') importSkill(path: string, expectedFingerprint?: string): Promise<string>

/**
 * 读取归档用的受管技能文件及启停状态。
 * @param maximum 归档当前还可容纳的原始文件字节数。
 * @returns 独立元数据和文件。额外来源与删除区由当前实例保有。
 */
exportSkillBackup(maximum: number): Promise<{ document: string; files: SkillBackupFile[] }>

/**
 * 验证外层归档中技能数据的结构和文件归属。
 * @param document 技能清单。
 * @param files 归档中的受管文件。
 */
validateSkillBackup(document: string, files: readonly SkillBackupFile[]): void

/**
 * 验证候选技能可由原生解析器读取，暂存内容在返回前清理。
 * @param document 技能清单。
 * @param files 归档中的受管文件。
 * @returns 所有正文校验完成。
 */
async verifySkillBackup(document: string, files: readonly SkillBackupFile[]): Promise<void>

/**
 * 检查目标端同名文件、启停与外部来源。
 * @param document 技能清单。
 * @param files 归档中的受管文件。
 * @returns 当前无冲突时完成，不写入目标。
 */
async checkSkillBackupTarget(document: string, files: readonly SkillBackupFile[]): Promise<void>

/**
 * 逐个发布目标端缺少的完整技能。已发布的相同文件及状态可在续办时直接复用。
 * @param document 技能清单。
 * @param files 归档中的受管文件。
 * @returns 文件及原生目录更新完成。
 */
restoreSkillBackup(document: string, files: readonly SkillBackupFile[]): Promise<void>

/**
 * 将受管副本移动到当前实例的恢复区，不访问导入来源。
 * @param request 名称与当前编辑原文。
 * @returns 可恢复移动及目录刷新完成。
 */
@Remote('deleteSkill') deleteSkill(request: { name: string; previous: string }): Promise<void>

/**
 * 保存 MCP 定义；不会连接或调用工具。
 * @param request 当前配置和观察修订。
 * @returns 持久化的新定义。
 */
@Remote('saveServer') saveServer(request: { server: McpServer; ifRevision: number | null }): Promise<McpServer>

/**
 * 导出已保存的 MCP 定义及凭据引用，不解析目标端或源端的凭据值。
 * @returns 版本化的连接文档。没有受管连接时省略该区段。
 */
exportMcpBackup(): string | undefined

/**
 * 校验归档，并按需拒绝目标端同 ID 或命名空间的冲突。
 * @param document 连接归档。
 * @param forRestore 是否验证目标端。
 */
validateMcpBackup(document: string, forRestore: boolean = false): void

/**
 * 恢复缺少的定义。目标端已有的相同连接保留原状态，导入的连接保持停用。
 * @param document 连接归档。
 * @returns 已保存缺少的定义，既有凭据和运行连接由目标实例保有。
 */
restoreMcpBackup(document: string): Promise<void>

/**
 * 将常见 mcpServers JSON 转为待审阅配置，不保存或启动。
 * @param document 用户提供的配置原文。
 * @param format JSON／JSONC 或 TOML 格式；省略时按 JSON／JSONC 解析。
 * @returns 每项可独立编辑保存的定义。
 */
@Remote('previewServers') previewServers(document: string, format?: 'json' | 'toml'): McpServer[]

/**
 * 用户请求时发现常用应用和当前项目的 MCP 文件，只返回无秘密摘要。
 * @param cwd 当前项目目录。
 * @returns 来源、文件错误、停用与重复状态，不写入或挂载。
 */
@Remote('scanMcpSources') scanMcpSources(cwd?: string): Promise<McpSourceScan>

/**
 * 读取用户选中的来源条目；原文件变化时要求重新扫描。
 * @param selection 已观察到的文件、名称和指纹。
 * @param cwd 当前项目。
 * @returns 尚未保存的连接草稿，完整值只在本次审阅中返回。
 */
@Remote('previewMcpSource') async previewMcpSource(selection: McpSourceSelection, cwd?: string): Promise<McpServer>

/**
 * 浏览公开 MCP 官方目录，不解析凭据或启动服务。
 * @param request 搜索词、游标与刷新标记。
 * @param signal 当前请求取消信号。
 * @returns 当前目录页及缓存、过期或限流状态。
 */
@Remote('browseMcpCatalog') async browseMcpCatalog(request: { query: string; cursor?: string; refresh?: boolean }, signal: AbortSignal): Promise<McpCatalogPage>

/**
 * 并行浏览公开 Skill 来源，单源不可用作为来源状态返回。
 * @param request 搜索词与明确刷新标记。
 * @param signal 当前操作取消信号。
 * @returns 原始来源链接与分别可观察的读取状态。
 */
@Remote('browseSkillMarket') browseSkillMarket(request: { query: string; cursor?: string; refresh?: boolean }, signal: AbortSignal): Promise<SkillMarketPage>

/**
 * 固定本次下载字节并交给原生包校验，不执行包内容或发布 Skill。
 * @param id 用户已观察到的市场条目身份。
 * @param signal 当前操作取消信号。
 * @returns 受限时效的预览与完整文件指纹，返回前清理下载中间文件。
 */
@Remote('previewMarketSkill') previewMarketSkill(id: SkillMarketId, signal: AbortSignal): Promise<SkillMarketPreview>

/**
 * 将已审阅的同一份暂存包发布到受管目录，不重新下载或覆盖同名目录。
 * @param request 预览身份与用户观察到的文件指纹。
 * @returns 已导入的 Skill 名称；过期预览需要重新审阅。
 */
@Remote('importMarketSkill') importMarketSkill(request: { id: SkillMarketPreviewId; fingerprint: string }): Promise<string>

/**
 * 关闭预览时释放该包；已释放的身份可重复关闭。
 * @param id 本次临时预览身份。
 * @returns 暂存清理完成。
 */
@Remote('releaseMarketSkill') releaseMarketSkill(id: SkillMarketPreviewId): Promise<void>

/**
 * 查看当前实例可恢复的受管 Skill，不混入外部 Skill 或自动清空记录。
 * @returns 最近删除在前的原包记录。
 */
@Remote('trashedSkills') trashedSkills(): Promise<TrashedSkill[]>

/**
 * 校验并恢复原始完整包，同名现有 Skill 不会被覆盖。
 * @param id 已观察到的删除记录身份。
 * @returns 已恢复名称，并使资源目录失效重读。
 */
@Remote('restoreSkill') restoreSkill(id: SkillTrashId): Promise<string>

/**
 * 写入连接专属凭据，不返回明文。
 * @param request 连接、目标字段和值。
 * @returns 可保存在配置中的引用。
 */
@Remote('saveSecret') async saveSecret(request: { id: McpId; target: 'env' | 'header'; key: string; value: string }): Promise<string>

/**
 * 删除连接定义并停止其运行实例。
 * @param id 连接标识。
 * @returns 删除完成。
 */
@Remote('deleteServer') deleteServer(id: McpId): Promise<void>

/** 不扫描技能目录或发起握手的 MCP 运行摘要。
 * @returns 启用服务、当前连接、最近测试、失败及过期数量。
 */
activitySummary(): { enabled: number connected: number tested: number failed: number stale: number services: McpServiceObservation[] }

/**
 * 在独立作用域检查握手和发现，返回前释放连接；取消保留旧记录，过期检查以 conflict 失败且不写回目录。
 * @param id 已保存连接。
 * @param signal 请求取消信号。
 * @returns 含检查时间、耗时、失败类别和工具清单的结果；运行连接状态不受影响。
 */
@Remote('testServer') async testServer(id: McpId, signal: AbortSignal): Promise<McpStatus>

/**
 * 校验本次会话明确引用的资源，缺失时停止启动或首轮请求。
 * @param agent 当前 Agent。
 * @param role 当前预设代际的角色。
 * @returns 所有明确引用仍可用。
 */
async assertAvailable(agent: Agent, role: Role): Promise<void>

/**
 * 绑定角色资源到实际 Agent，所有注册随 Agent 释放。
 * @param agent 当前 Agent。
 * @param role 本次角色配置。
 * @returns 初始连接结算完成。
 */
async bind(agent: Agent, role: Role): Promise<void>
```

Types: [Agent](core.md)

Source: [`packages/atlas/atlas-agents/src/resources.ts`](../../packages/atlas/atlas-agents/src/resources.ts)

<a id="ctxatlasroles--atlasroles"></a>

### `ctx.atlasRoles` — `AtlasRoles`

角色的持久配置、生成请求与组合注册。

```ts cordis-catalog
/**
 * 检查标识是否属于本实例成功挂载的源码模式。
 * @param id 原生预设或角色标识。
 * @returns 模式由源码提供且没有被用户角色占用时为真。
 */
isBuiltInMode(id: RoleId | string): boolean

/**
 * 读取角色和当前可用资源。
 * @param cwd 可选项目目录。
 * @returns 不含秘密的编辑清单。
 */
@Remote('catalog') async catalog(cwd?: string): Promise<RoleCatalog>

/**
 * 订阅目录；变更不会轮询或覆盖客户端草稿。
 * @param cwd 项目目录。
 * @param signal 订阅释放信号。
 * @returns 当前基线及后续快照。
 */
@Remote({ mode: 'stream' }) async *followCatalog(cwd: string | undefined, signal: AbortSignal): AsyncIterable<RoleCatalog>

/**
 * 只检查配置与资源引用，不执行角色任务。
 * @param role 待检查配置。
 * @param cwd 项目目录。
 * @returns 缺失项及就绪状态。
 */
@Remote('check') async check(role: Role, cwd?: string): Promise<RoleCheck>

/**
 * 保存角色并更新后续 Agent 可用的定义，运行中 Agent 保留原生代际。
 * @param request 当前角色和观察修订。
 * @returns 已保存角色。
 */
@Remote('save') save(request: RoleWrite): Promise<Role>

/**
 * 导出当前持久角色及其资源引用，原生预设、内置模式和默认角色选择由目标实例持有。
 * @param forStock 导出到原版 DSH 时统一角色及其委派引用的标识。
 * @returns 可由另一个 Atlas 角色服务读取的版本化文档。
 */
exportBackup(forStock: boolean = false): string

/**
 * 转换导出归档中其他领域保存的角色引用。
 * @param id 源配置档的预设标识。
 * @returns 目标原版 DSH 配置档的预设标识。
 */
presetIdForStock(id: string): string

/**
 * 校验角色归档结构，并可检查当前预设和目标角色的身份冲突。
 * @param document 已通过归档校验的角色文档。
 * @param forRestore 是否同时检查当前目标。
 * @returns 目标检查启用时等待原生预设目录。
 */
validateBackup(document: string, forRestore: boolean = false): void | Promise<void>

/**
 * 恢复角色定义，逐项保留版本。失败后可再次导入同一归档。
 * @param document 已通过归档校验的角色文档。
 * @returns 所有归档角色均存在且应启用的角色已按宿主规则注册。
 */
restoreBackup(document: string): Promise<void>

/**
 * 将角色设为后续新会话默认值。
 * @param id 可用角色。
 * @returns 设置持久化完成。
 */
@Remote('makeDefault') makeDefault(id: RoleId): Promise<void>

/**
 * 删除非默认角色；引用它的配置需显式重新选择。
 * @param id 角色身份。
 * @returns 删除完成。
 */
@Remote('deleteRole') deleteRole(id: RoleId): Promise<void>

/**
 * 根据实际目录生成结构化草稿；不写角色、不安装资源。
 * @param request 描述、模型和可选基础角色。
 * @param signal 请求取消信号。
 * @returns 待用户审阅的角色配置。
 */
@Remote('generate') async generate(request: GenerateRoleRequest, signal: AbortSignal): Promise<Role>
```

Source: [`packages/atlas/atlas-agents/src/roles.ts`](../../packages/atlas/atlas-agents/src/roles.ts)

<a id="ctxatlassuggestions--atlassuggestions"></a>

### `ctx.atlasSuggestions` — `AtlasSuggestions`

并行调用共享同一轮的生成，最后一个读者离开时释放正在执行的模型请求。

```ts cordis-catalog
/** 为仍是最新的完整问答生成可选草稿。
 * @param sessionId 用户可发送消息的原会话。
 * @param turn 客户端正在查看的最新轮次。
 * @param signal 客户端取消信号。
 * @returns 单行推荐，或没有可用推荐时的空值。
 */
@Remote({ resources: { session: sessionId => sessionId } }) async generate(sessionId: SessionId, turn: number, signal: AbortSignal): Promise<string | null>
```

Types: [SessionId](core.md)

Source: [`packages/atlas/atlas-agents/src/suggestions.ts`](../../packages/atlas/atlas-agents/src/suggestions.ts)

<a id="ctxatlasworkbench--atlasworkbench"></a>

### `ctx.atlasWorkbench` — `AtlasWorkbench`

素材服务保留既有存储与历史备份格式。

```ts cordis-catalog
/**
 * 获取当前工作台快照。
 * @returns 按置顶与修改时间排序的便签、定义和运行历史。
 */
@Remote('catalog') catalog(): WorkbenchCatalog

/**
 * 按观察版本原子保存便签，冲突不会覆盖较新修改。
 * 采纳正文引用的本便签图片，新副本也可采纳来源待保存图片。
 * 副本保存不移除来源待保存图片；失败保留待保存图片。
 * @param request - 内容、颜色、置顶及文件引用。
 * @returns 保存后的便签。
 */
@Remote('saveNote') saveNote(request: NoteWrite): Promise<AtlasNote>

/** 将用户图片交给原生附件准入，暂存为该便签可引用的图片；不创建素材或触发学习。
 * @param id 草稿或已保存便签的稳定标识。
 * @param input 用户上传的编码图片，不接受已有附件引用。
 * @param signal 上传生命周期；取消后不授予图片引用，原生写入仍等待完成。
 * @returns 原生图片引用；保存正文引用后才进入便签，失败可使用同一标识重试。
 */
@Remote('uploadImage') uploadImage(id: NoteId, input: EncodedImageAttachment, signal: AbortSignal): Promise<ImageAttachmentRef>

/** 收藏已结算回答，保留 Host 核对的原文和原生图片；重复 ID 不重复创建。
 * @param sessionId 回答所属会话。
 * @param messageId 已保存的助手消息。
 * @param id 客户端为本次收藏保留的稳定素材标识。
 * @param signal 调用生命周期。
 * @returns 已持久化的素材；失败不修改既有素材。
 */
@Remote({ resources: { session: sessionId => sessionId } }) captureAnswer(sessionId: SessionId, messageId: MessageId, id: NoteId, signal: AbortSignal): Promise<AtlasNote>

/** 定位旧素材保存的回答，沿用原会话读取权限。
 * @param sessionId 来源会话。
 * @param messageId 来源快照保存的助手消息身份。
 * @param signal 当前导航的取消信号。
 * @returns 持久回答事件序号。
 */
@Remote({ resources: { session: sessionId => sessionId } }) sourceAnswerSeq(sessionId: SessionId, messageId: MessageId, signal: AbortSignal): Promise<SessionSeq>

/** 只读取当前素材持有或本次运行中为该便签上传的原生图片，不依赖原会话仍存在。
 * @param id 素材标识。
 * @param attachmentId 该素材已持有或待保存的图片标识。
 * @param signal 预览生命周期。
 * @returns 图片数据 URL；缺失或不属于素材的图片拒绝读取。
 */
@Remote('imagePreview') imagePreview(id: NoteId, attachmentId: AttachmentId, signal: AbortSignal): Promise<string>

/**
 * 删除确切版本的便签。
 * @param request - 便签与观察版本。
 * @returns 是否删除了存在的记录。
 */
@Remote('deleteNote') deleteNote(request: { readonly id: NoteId; readonly ifVersion: number }): Promise<boolean>

/**
 * 导出有稳定顺序的工作台业务备份，不包含原生会话或凭据。
 * @returns 版本化 JSON 文档。
 */
exportBackup(): string

/**
 * 验证备份数据，不修改领域。
 * @param document - 受版本和持久 schema 约束的 JSON。
 * @param forRestore - 同时预检当前领域是否与恢复内容兼容。
 */
validateBackup(document: string, forRestore: boolean = false): void

/**
 * 恢复空领域或相同备份的已写入子集；所有冲突都在写入前拒绝。
 * @param document - 已验证的工作台备份。
 * @returns 全部缺失记录持久化后结束；重复调用幂等，运行中记录转为中断。
 */
restoreBackup(document: string): Promise<void>
```

Types: [AttachmentId](attachment.md) · [EncodedImageAttachment](attachment.md) · [ImageAttachmentRef](attachment.md) · [MessageId](llm-streaming.md) · [SessionId](core.md) · [SessionSeq](session.md)

Source: [`packages/atlas/atlas-workbench/src/index.ts`](../../packages/atlas/atlas-workbench/src/index.ts)

<a id="atlas-channels-events"></a>

### `atlas-channels/*` events

<a id="atlas-channelsstatus-changed--parallel"></a>

#### `atlas-channels/status-changed` — parallel

已持有的运行状态变化，不触发外部调用。 @mode parallel

```ts cordis-catalog
/** 已持有的运行状态变化，不触发外部调用。 @mode parallel */
'atlas-channels/status-changed'(): void
```

Source: [`packages/atlas/atlas-channels/src/index.ts`](../../packages/atlas/atlas-channels/src/index.ts)

<a id="atlas-costs-events"></a>

### `atlas-costs/*` events

<a id="atlas-costspricing-updated--emit"></a>

#### `atlas-costs/pricing-updated` — emit

参考价格或同步状态改变，使可见统计失效。 @mode emit

```ts cordis-catalog
/** 参考价格或同步状态改变，使可见统计失效。 @mode emit */
'atlas-costs/pricing-updated'(): void
```

Source: [`packages/atlas/atlas-costs/src/index.ts`](../../packages/atlas/atlas-costs/src/index.ts)

<a id="atlas-decision-events"></a>

### `atlas-decision/*` events

<a id="atlas-decisionstatus-changed--parallel"></a>

#### `atlas-decision/status-changed` — parallel

判断配置、在途请求或最近结果变化。 @mode parallel

```ts cordis-catalog
/** 判断配置、在途请求或最近结果变化。 @mode parallel */
'atlas-decision/status-changed'(): void
```

Source: [`packages/atlas/atlas-decision/src/index.ts`](../../packages/atlas/atlas-decision/src/index.ts)

<a id="atlas-learning-events"></a>

### `atlas-learning/*` events

<a id="atlas-learningstatus-changed--parallel"></a>

#### `atlas-learning/status-changed` — parallel

已持有的运行状态变化，不触发外部调用。 @mode parallel

```ts cordis-catalog
/** 已持有的运行状态变化，不触发外部调用。 @mode parallel */
'atlas-learning/status-changed'(): void
```

Source: [`packages/atlas/atlas-learning/src/index.ts`](../../packages/atlas/atlas-learning/src/index.ts)

<a id="atlas-memory-events"></a>

### `atlas-memory/*` events

<a id="atlas-memorychanged--parallel"></a>

#### `atlas-memory/changed` — parallel

知识事务提交后的非阻塞失效通知。

```ts cordis-catalog
/** 知识事务提交后的非阻塞失效通知。
 * @mode parallel
 * @param revision 已提交的库修订。
 */
'atlas-memory/changed'(revision: number): void
```

Source: [`packages/atlas/atlas-memory/src/index.ts`](../../packages/atlas/atlas-memory/src/index.ts)

<a id="atlas-memoryembedding-index-changed--parallel"></a>

#### `atlas-memory/embedding-index-changed` — parallel

显式语义准备任务的进度或终态发生变化。

```ts cordis-catalog
/** 显式语义准备任务的进度或终态发生变化。
 * @mode parallel
 */
'atlas-memory/embedding-index-changed'(): void
```

Source: [`packages/atlas/atlas-memory/src/index.ts`](../../packages/atlas/atlas-memory/src/index.ts)

<a id="atlas-memoryentity-classification-changed--parallel"></a>

#### `atlas-memory/entity-classification-changed` — parallel

显式实体分类任务的进度或状态发生变化。

```ts cordis-catalog
/** 显式实体分类任务的进度或状态发生变化。
 * @mode parallel
 */
'atlas-memory/entity-classification-changed'(): void
```

Source: [`packages/atlas/atlas-memory/src/index.ts`](../../packages/atlas/atlas-memory/src/index.ts)

<a id="atlas-recovery-events"></a>

### `atlas-recovery/*` events

<a id="atlas-recoverystatus-changed--parallel"></a>

#### `atlas-recovery/status-changed` — parallel

备份策略、操作或恢复安排变化。 @mode parallel

```ts cordis-catalog
/** 备份策略、操作或恢复安排变化。 @mode parallel */
'atlas-recovery/status-changed'(): void
```

Source: [`packages/atlas/atlas-recovery/src/index.ts`](../../packages/atlas/atlas-recovery/src/index.ts)

<a id="atlas-resources-events"></a>

### `atlas-resources/*` events

<a id="atlas-resourcesstatus-changed--parallel"></a>

#### `atlas-resources/status-changed` — parallel

已持有的运行状态变化，不触发外部调用。 @mode parallel

```ts cordis-catalog
/** 已持有的运行状态变化，不触发外部调用。 @mode parallel */
'atlas-resources/status-changed'(): void
```

Source: [`packages/atlas/atlas-agents/src/resources.ts`](../../packages/atlas/atlas-agents/src/resources.ts)

<a id="atlas-workbench-events"></a>

### `atlas-workbench/*` events

<a id="atlas-workbenchnote-changed--emit"></a>

#### `atlas-workbench/note-changed` — emit

已提交素材变更的失效通知，不携带正文或授权后台发送。

```ts cordis-catalog
/**
 * 已提交素材变更的失效通知，不携带正文或授权后台发送。
 * @param id 受影响便签；恢复可使用空值表示重新核对。
 * @mode emit
 */
'atlas-workbench/note-changed'(id: NoteId | null): void
```

Source: [`packages/atlas/atlas-workbench/src/index.ts`](../../packages/atlas/atlas-workbench/src/index.ts)
<!-- END GENERATED cordis-surface -->

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
