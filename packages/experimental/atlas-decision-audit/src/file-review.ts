/** 独立候选包的文件审核记录只保留诊断历史。 @module */
import { appendPluginRecord, pluginRecordOf, type Session, type SessionEvent, type SessionSeq } from '@deepseek-ai/dsh-session'

const type = 'plugin:atlas-decision-audit/file-review'
type FileReviewFrame = { type: 'atlas-approval/configured' | 'atlas-approval/observed'; data: unknown }

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** 文件审核的设置或观察帧，读取时不能据此恢复授权。 */
    'plugin:atlas-decision-audit/file-review': FileReviewFrame
  }
}

/** 保存独立包的文件审核帧。 @param session 原生会话。 @param frame 要确认的帧。 @returns 提交序号。 */
export function appendFileReviewAudit(session: Session, frame: FileReviewFrame): SessionSeq {
  return appendPluginRecord(session, type, frame)
}

/** 取出用于同次持久化确认的帧。 @param event 持久化读回事件。 @returns 帧内容或空值。 */
export function fileReviewAuditOf(event: SessionEvent): unknown {
  const record = pluginRecordOf(event)
  if (record?.type === type) return record.data
}
