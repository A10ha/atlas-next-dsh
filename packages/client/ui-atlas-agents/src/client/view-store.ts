/**
 * 页面导航与非敏感草稿由注册实例持有。
 * @module
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { Role, McpServer } from '@deepseek-ai/dsh-atlas-agents/types'

/** 配置中心页签。 */
export type ConfigTab = 'roles' | 'skills' | 'mcp' | 'plugins'
/** 只在保存动作中传递，不写入共享草稿的敏感值。 */
export interface McpSecretWrite { target: 'env' | 'header'; key: string; value: string }
/** 编辑状态不复制 Host 的业务目录。 */
export interface ConfigView {
  tab: ConfigTab
  role: Role | null
  roleRevision: number | null
  proposal: Role | null
  ai: boolean
  instruction: string
  model: string
  search: string
  server: McpServer | null
  serverRevision: number | null
  skill: {
    name: string
    description: string
    document: string
    previous: string | null
    path: string | null
    editable: boolean
    editing: boolean
  } | null
  busy: boolean
  trials: string[]
  notice: { id: number; error: boolean; message: string } | null
}
type ConfigActions = {
  tab: (draft: ConfigView, value: ConfigTab) => void
  search: (draft: ConfigView, value: string) => void
  editRole: (draft: ConfigView, role: Role, revision: number | null) => void
  changeRole: (draft: ConfigView, role: Role) => void
  closeRole: (draft: ConfigView) => void
  ai: (draft: ConfigView, value: boolean) => void
  instruction: (draft: ConfigView, value: string) => void
  model: (draft: ConfigView, value: string) => void
  proposal: (draft: ConfigView, value: Role | null) => void
  editServer: (draft: ConfigView, server: McpServer, revision: number | null) => void
  changeServer: (draft: ConfigView, server: McpServer) => void
  closeServer: (draft: ConfigView) => void
  skill: (draft: ConfigView, value: ConfigView['skill']) => void
  busy: (draft: ConfigView, value: boolean) => void
  trial: (draft: ConfigView, id: string) => void
  notice: (draft: ConfigView, value: ConfigView['notice']) => void
}
/**
 * 创建由 main 插槽拥有的共享交互状态。
 * @returns 草稿与操作集。
 */
export function createConfigViewStore(): EngineStoreHandle<ConfigView, ConfigActions> {
  return defineStore({
    init: (): ConfigView => ({ tab: 'roles', role: null, roleRevision: null, proposal: null, ai: false, instruction: '', model: '', search: '', server: null, serverRevision: null, skill: null, busy: false, trials: [], notice: null }),
    actions: {
      tab: (d, value: ConfigTab) => { d.tab = value; d.search = '' },
      search: (d, value: string) => { d.search = value },
      editRole: (d, role: Role, revision: number | null) => { d.role = role; d.roleRevision = revision; d.tab = 'roles'; d.ai = false; d.proposal = null },
      changeRole: (d, role: Role) => { d.role = role },
      closeRole: (d) => { d.role = null; d.proposal = null; d.ai = false },
      ai: (d, value: boolean) => { d.ai = value },
      instruction: (d, value: string) => { d.instruction = value },
      model: (d, value: string) => { d.model = value },
      proposal: (d, value: Role | null) => { d.proposal = value },
      editServer: (d, server: McpServer, revision: number | null) => { d.server = server; d.serverRevision = revision; d.tab = 'mcp' },
      changeServer: (d, server: McpServer) => { d.server = server },
      closeServer: (d) => { d.server = null },
      skill: (d, value: ConfigView['skill']) => { d.skill = value; d.tab = 'skills' },
      busy: (d, value: boolean) => { d.busy = value },
      trial: (d, id: string) => { if (!d.trials.includes(id)) d.trials.push(id) },
      notice: (d, value: ConfigView['notice']) => { d.notice = value },
    },
  })
}
