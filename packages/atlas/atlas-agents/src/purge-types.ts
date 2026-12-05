/** Purge 工作模式的会话记录与权限恢复值。 @module */
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { ApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

/** 进入模式前的精确权限；退出时不采用后来变化的部署默认值。 */
export interface PurgePreviousPermission {
  sandbox: SandboxMode
  approval: ApprovalPolicy
  preset: string
}

/** 模式开启前保存恢复值，关闭记录只在权限恢复成功后提交。 */
export type PurgeState = { active: true; previous: PurgePreviousPermission } | { active: false }

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** 用户选择的 Purge 模式及其权限恢复值。 */
    'atlas-purge/state': PurgeState
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** 当前会话是否启用 Purge；权限细节仍由原生权限投影提供。 */
    atlasPurge: { active: boolean }
  }
}
