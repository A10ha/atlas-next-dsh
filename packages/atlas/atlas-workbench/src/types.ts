/** Atlas 便签、已审核流程和运行历史的客户端数据。 @module */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
/** 便签标识。 */
export type NoteId = Branded<'AtlasNoteId'>
/** 流程标识。 */
export type FlowId = Branded<'AtlasFlowId'>
/** 运行标识。 */
export type FlowRunId = Branded<'AtlasFlowRunId'>
/** Host 从原生回答构造的不可变来源快照。 */
export interface MaterialSource {
  readonly sessionId: SessionId
  readonly messageId: MessageId
  readonly time: number
  readonly text: string
}
/** 可持久化的便签。 */
export interface AtlasNote {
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
/** 待创建或编辑的便签。 */
export interface NoteWrite {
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

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'atlas-material/invalid': { reason: 'unavailable' | 'missing-answer' | 'empty-answer' | 'conflict' | 'missing-image' }
  }
}
/** 图定义作为已验证 JSON 保存；审核只针对同一版本。 */
export interface AtlasFlow {
  readonly id: FlowId
  readonly version: number
  readonly name: string
  readonly description: string
  readonly document: string
  readonly reviewed: boolean
  readonly updatedAt: number
}
/** 一个流程的持久运行结果。 */
export interface AtlasFlowRun {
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
/** 工作台统一读快照。 */
export interface WorkbenchCatalog {
  readonly notes: readonly AtlasNote[]
  readonly flows: readonly AtlasFlow[]
  readonly runs: readonly AtlasFlowRun[]
}

/** 历史工具流节点格式，仅用于备份校验。 */
export type FlowNode =
  | { id: string; kind: 'task'; prompt: string }
  | { id: string; kind: 'confirm'; reason: string }
  | { id: string; kind: 'loop'; times: number; body: FlowNode[] }
  | { id: string; kind: 'branch'; contains: string; yes: FlowNode[]; no: FlowNode[] }
  | { id: string; kind: 'call'; flowId: string }
