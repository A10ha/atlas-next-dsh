/** 可核验、带方向的实体与做法关系。 @module */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { AtlasEntityId, AtlasMemoryId, MemoryScope, MemorySource } from './types.ts'
import type { AtlasMemorySourceId } from './governance-types.ts'

/** 已保存关系的独立身份。 */
export type AtlasKnowledgeLinkId = Branded<'AtlasKnowledgeLinkId'>
/** 实体与做法分别沿用自己的身份与观察版本。 */
export type MemoryLinkEndpoint =
  | { kind: 'entity'; id: AtlasEntityId; revision: number }
  | { kind: 'method'; id: AtlasMemoryId; revision: number }
/** 有固定方向及允许端点的谓词。 */
export type MemoryLinkPredicate = 'belongs-to' | 'adopts' | 'responsible-for' | 'applies-to' | 'uses' | 'requires' | 'replaces'
/** 每条依据必须仍属于一个已确认的知识修订。 */
export interface MemoryLinkEvidence {
  memoryId: AtlasMemoryId
  revision: number
  quote: string
}
/** 同范围的持久关系；相同陈述可以积累独立的依据。 */
export interface MemoryKnowledgeLink {
  id: AtlasKnowledgeLinkId
  scope: MemoryScope
  from: MemoryLinkEndpoint
  to: MemoryLinkEndpoint
  predicate: MemoryLinkPredicate
  detail: string
  evidence: MemoryLinkEvidence[]
  revision: number
}
/** 关系详情使用当前名称及仍有效的来源。 */
export interface MemoryKnowledgeLinkView extends Omit<MemoryKnowledgeLink, 'evidence'> {
  fromTitle: string
  toTitle: string
  evidence: (MemoryLinkEvidence & { title: string; source: MemorySource })[]
}
/** 手动建边、修订或移除时核对所见版本。 */
export type MemoryKnowledgeLinkCommand =
  | {
    action: 'save'
    id?: AtlasKnowledgeLinkId | undefined
    ifRevision?: number | undefined
    scope: MemoryScope
    from: MemoryLinkEndpoint
    to: MemoryLinkEndpoint
    predicate: MemoryLinkPredicate
    detail: string
    evidence: MemoryLinkEvidence
  }
  | {
    action: 'remove'
    id: AtlasKnowledgeLinkId
    ifRevision: number
  }

/** 模型只能建议已引用的对象、观察过的做法或本条待审做法。 */
export type ProposedLinkEndpoint =
  | { kind: 'entity'; name: string }
  | { kind: 'method'; id: AtlasMemoryId; version: string }
  | { kind: 'proposed-method' }
/** 提案内独立可选的关系，证据必须位于提案的正式引用内。 */
export interface ProposedKnowledgeLink {
  from: ProposedLinkEndpoint
  to: ProposedLinkEndpoint
  predicate: MemoryLinkPredicate
  detail: string
  sourceId: AtlasMemorySourceId
  quote: string
}
