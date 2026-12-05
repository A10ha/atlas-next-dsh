/**
 * Bot 页面选择与非敏感草稿在应用运行期间保留，不写持久存储。
 * @module
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { ChannelNode, ChannelNodeId } from '@deepseek-ai/dsh-atlas-channels/types'

/** Bot 详情视图。 */
export type BotTab = 'overview' | 'sessions' | 'configuration' | 'diagnostics'
interface BotViewState {
  selected: ChannelNodeId | null
  tab: BotTab
  draft: ChannelNode | null
  ifRevision: number | null
  choosingPlatform: boolean
}
type BotViewActions = {
  select: (draft: BotViewState, id: ChannelNodeId | null) => void
  tab: (draft: BotViewState, tab: BotTab) => void
  edit: (draft: BotViewState, node: ChannelNode, ifRevision: number | null) => void
  change: (draft: BotViewState, node: ChannelNode) => void
  closeEditor: (draft: BotViewState) => void
  choosePlatform: (draft: BotViewState, choosing: boolean) => void
  saved: (draft: BotViewState, id: ChannelNodeId) => void
}
/**
 * 创建视图注册拥有的草稿实例。
 * @returns 非持久化视图与完整操作集。
 */
export function createBotViewStore(): EngineStoreHandle<BotViewState, BotViewActions> {
  return defineStore({
    init: (): BotViewState => ({ selected: null, tab: 'overview', draft: null, ifRevision: null, choosingPlatform: false }),
    actions: {
      select: (d, id) => { d.selected = id; d.tab = 'overview'; d.draft = null; d.choosingPlatform = false },
      tab: (d, tab) => { d.tab = tab },
      edit: (d, node, ifRevision) => { d.draft = node; d.ifRevision = ifRevision; d.choosingPlatform = false },
      change: (d, node) => { d.draft = node },
      closeEditor: (d) => { d.draft = null; d.choosingPlatform = false },
      choosePlatform: (d, choosing) => { d.choosingPlatform = choosing },
      saved: (d, id) => { d.selected = id; d.draft = null; d.ifRevision = null; d.choosingPlatform = false; d.tab = 'configuration' },
    },
  })
}
