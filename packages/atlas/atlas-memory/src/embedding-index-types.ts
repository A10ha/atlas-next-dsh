/** 显式范围向量准备任务的共享请求与进度。 @module */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { MemoryEmbeddingFailure, MemoryScope } from './types.ts'

/** 当前服务生命周期内的确切向量准备任务身份。 */
export type AtlasEmbeddingIndexId = Branded<'AtlasEmbeddingIndexId'>

/** 仅在观察到的向量配置下准备准确范围，不隐式跨范围。 */
export interface MemoryEmbeddingIndexRequest {
  scope: MemoryScope
  ifSettingsRevision: number
}

/** 显式准备可完成、取消或因配置及权限变化中断。 */
export interface MemoryEmbeddingBuildStatus {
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
