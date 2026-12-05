/** 记忆库拥有的扩展位置。 @module */
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasMemoryId, MemoryCreateRequest, MemoryScope, MemoryEntry } from '@deepseek-ai/dsh-atlas-memory/types'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 定位分类任务；当前记忆编辑草稿结束后再显示实体页。
     * @mode emit
     */
    'atlas-memory/open-classification'(): void
  }
}

/** 记忆、实体和素材整理共用的范围选择。 */
export interface MemoryScopeInput {
  readonly value: MemoryScope
  readonly disabled?: boolean
  /** 在图谱工具栏中通过同一个菜单选择完整范围。 */
  readonly filterMenu?: boolean
  readonly compact?: boolean
  readonly unselected?: boolean
  onChange(this: void, value: MemoryScope): void
}

/** 素材保留独立状态，候选写入与导航由记忆库拥有。 */
export interface MemoryMaterialsOwnerProps {
  readonly memories: readonly {
    readonly id: AtlasMemoryId
    readonly kind: MemoryEntry['kind']
    readonly title: string
    readonly text: string
    readonly searchText: string
    readonly label: string
    readonly scope: MemoryScope
    readonly status: MemoryEntry['status']
    readonly enabled: boolean
    readonly reviewRequired?: boolean | undefined
    readonly validFrom?: number | null | undefined
    readonly validUntil?: number | null | undefined
    readonly updatedAt: number
  }[]
  readonly loadingMemory: boolean
  readonly includeMaterials: boolean
  readonly creatingMaterial: boolean
  readonly selectedMemory: AtlasMemoryId | null
  onCollectionChange?(this: void, kind: 'all' | 'memory' | 'material'): void
  onSelectMemory(this: void, id: AtlasMemoryId | null): void
  onCloseMaterial(this: void): void
  /** 切换编辑布局；素材草稿跨面板保留，候选表单随页面结束。 @param editing 是否正在编辑。 @param kind 编辑内容。 */
  onMaterialEditing(this: void, editing: boolean, kind: 'material' | 'candidate'): void
  onRefreshMemory(this: void): Promise<void>
  onCandidate(this: void, request: MemoryCreateRequest, checkOnly: boolean): Promise<'saved' | 'failed' | 'unknown'>
  onViewCandidates(this: void): void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotFactoryMap {
    /** 用工作区与会话标题选择范围，已有范围缺席时仍保留原值。 */
    'atlas.memory.scope': { scope: 'root'; props: MemoryScopeInput; locale: 'atlas.memory' }
    /** 保存素材原句，来源必须来自已保存的素材快照。 */
    'atlas.memory.remember': { scope: 'root'; props: { source: { text: string; label: string }; onClose(this: void): void }; inject: { onCandidate: MemoryMaterialsOwnerProps['onCandidate'] }; locale: 'atlas.memory' }
  }
  interface SlotMap {
    /** 素材插件贡献列表和编辑，记忆库提供展示位置。 */
    'atlas.memory.materials': { kind: 'single'; scope: 'root'; owner: MemoryMaterialsOwnerProps }
  }
}
