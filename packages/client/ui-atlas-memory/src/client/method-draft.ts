/** 方法工作区草稿由插件注册实例持有，切换主面板时保留。 @module */
import type { AtlasMemoryId, AtlasPreparationId, MemoryEntry, MemorySource, MemoryScope, MethodPlan } from '@deepseek-ai/dsh-atlas-memory/types'

/** 可读预览的编辑基准随草稿固定，刷新不提升写入版本。 */
export interface MethodPlanDraft {
  title: string
  purpose: string
  steps: string
  boundaries: string
  task: string
  expectedJson: string
  baseVersion: string
  baseSource: MemorySource
  basePlan: MethodPlan
}
/** 一个未关闭的方法工作区；不持久到设备磁盘。 */
export interface MethodWorkspace {
  advanced?: true | undefined
  teaching?: { text: string; title: string; scope: MemoryScope; scopeChosen: boolean } | undefined
  id: AtlasMemoryId
  entry: MemoryEntry | null
  instruction: string
  scope: MemoryScope
  route: string
  draft: MethodPlanDraft | null
  attempt: { signature: string; id: AtlasPreparationId } | null
}
