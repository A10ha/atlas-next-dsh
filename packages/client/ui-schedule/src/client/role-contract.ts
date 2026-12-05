/** 自动化表单拥有角色值，插件贡献目录选择控件。 @module */
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { ReactNode } from 'react'

/** 新建会话的角色选择，空值使用运行时默认角色。 */
export interface ScheduleRoleInput {
  readonly value: string
  readonly disabled: boolean
  readonly label: string
  readonly defaultLabel: string
  readonly unavailableLabel: string
  /**
   * 使用任务表单的标准菜单行渲染提供方返回的选项。
   * @param choices 当前文案、可选角色及目录可用性。
   * @returns 与执行位置和工作区一致的菜单行。
   */
  renderRow(this: void, choices: {
    current: string
    items: readonly { id: string; label: string; disabled?: boolean }[]
    unavailable: boolean
  }): ReactNode
  /**
   * 更新当前草稿，不立即保存任务。
   * @param value 角色身份，空值跟随默认角色。
   */
  onChange(this: void, value: string): void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotFactoryMap {
    /** 统一角色目录提供的可选选择器。 */
    'schedule.task.role': { scope: 'root'; props: ScheduleRoleInput }
  }
}
