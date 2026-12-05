/** 当前实例恢复点、自动备份偏好与操作结果。 @module */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** 当前备份目录中的不可推断文件标识。 */
export type BackupId = Branded<'AtlasBackupId'>
/** 当前应用快照管理的文件类别。 */
export type BackupCategory = 'storages' | 'sessions' | 'attachments' | 'managed-skills'
/** 用户可调整的本地备份策略；自动清理只针对自动备份。 */
export interface BackupPreferences {
  /** Host 电脑上可写的绝对保存路径，不位于被备份的数据子目录。 */
  readonly directory: string
  /** 仅在显式开启后按期限等待空闲备份。 */
  readonly automatic: boolean
  /** 自动备份之间的小时数，允许 1–720。 */
  readonly intervalHours: number
  /** 成功备份后保留的有效自动副本数，允许 1–365。 */
  readonly keepCount: number
}
/** 备份列表不包含个人正文；损坏文件保留并标记，不参与自动清理。 */
export interface BackupRecord {
  readonly id: BackupId
  readonly name: string
  readonly createdAt: number
  readonly bytes: number
  readonly kind: 'manual' | 'automatic' | 'safety'
  readonly valid: boolean
}
/** 预览与恢复再次读取同一份文档，并核对完整文档摘要。 */
export interface BackupPreview {
  readonly digest: string
  readonly createdAt: number
  readonly appVersion: string
  readonly files: number
  readonly bytes: number
  readonly sessions: number
  readonly categories: readonly { readonly name: BackupCategory; readonly files: number; readonly bytes: number }[]
  readonly settings: readonly string[]
  readonly secretsOmitted: readonly string[]
}
/** 页面可见的实际调度状态；失败与未执行不等同于成功。 */
export interface RecoveryStatus {
  readonly maxBackupBytes: number
  readonly preferences: BackupPreferences
  readonly revision: string
  readonly records: readonly BackupRecord[]
  readonly lastBackupAt: number | null
  readonly nextBackupAt: number | null
  readonly automaticState: 'off' | 'scheduled' | 'waiting' | 'failed'
  readonly pendingRestore: boolean
  /** 当前应用的 Atlas 领域服务已就绪，可以下载插件归档。 */
  readonly portableExportAvailable?: boolean
  /** 独立领域导入已保存确认归档，尚未确认全部写入。 */
  readonly pendingImport?: boolean
}
/** 整应用恢复等待重启，独立领域导入已完成写入。 */
export interface RestoreResult {
  readonly restartRequired: boolean
  readonly safetyBackup: string
}
/** 客户端可本地化的稳定失败类别。 */
export type RecoveryFailure = 'busy' | 'invalid-backup' | 'too-large' | 'directory' | 'layout' | 'conflict' | 'pending-restore' | 'restore-unavailable' | 'owner-required' | 'import-conflict' | 'import-incomplete' | 'storage'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'atlas-recovery/failed': { code: RecoveryFailure }
  }
}
