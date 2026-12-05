/** 侧栏布局的部署配置；默认保持上游顺序。 @module */
import z from '@deepseek-ai/schemastery'

/** 全局面板相对工作区列表的位置。 */
export interface Config {
  /** 全局面板在工作区之前或之后显示。 */
  readonly panelPlacement: 'before-workspaces' | 'after-workspaces'
}

/** 校验侧栏布局选择。 */
export const Config: z<Partial<Config>, Config> = z.object({
  panelPlacement: z.union(['before-workspaces', 'after-workspaces']).default('before-workspaces'),
})

/** Host 在页面初始化阶段发布的配置键。 */
export const SIDEBAR_CONFIG_GLOBAL = '__dshSidebarConfig'
