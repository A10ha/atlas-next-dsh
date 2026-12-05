/** 原版 Session 的 Atlas 判断审计适配。 @module */
import { z } from 'zod'
import { appendPluginRecord, pluginRecordOf, type Session, type SessionEvent, type SessionSeq } from '@deepseek-ai/dsh-session'
import { AtlasDecision, decisionId, type DecisionAuditFrame } from '@deepseek-ai/dsh-atlas-decision'

const recordType = 'plugin:atlas-decision-audit/choice'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** 独立 Atlas 的判断输入和结果，按判断标识及轮次配对。 */
    'plugin:atlas-decision-audit/choice': DecisionAuditFrame
  }
}

const id = z.string().min(1).max(200).transform(decisionId)
const probability = z.number().min(0).max(1)
const tokenCount = z.number().int().nonnegative().nullable()
const frames = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('atlas-decision/requested'), data: z.strictObject({
    id, purpose: z.enum(['knowledge', 'tool', 'connection-test']), policyVersion: z.string().min(1).max(200),
    connection: z.strictObject({ endpoint: z.string().max(2048), model: z.string().max(200), revision: z.number().int().nonnegative() }),
    state: z.string(), questions: z.record(z.string(), z.strictObject({ instructions: z.string(),
      criteria: z.object({ abstain: z.string() }).catchall(z.string().nullable()) })),
  }) }),
  z.strictObject({ type: z.literal('atlas-decision/settled'), data: z.strictObject({ id, outcome: z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), model: z.string(), answers: z.record(z.string(), z.strictObject({
      type: z.literal('choice'), choice: z.string(), probabilities: z.record(z.string(), probability), confidence: probability,
    })), usage: z.strictObject({ inputTokens: tokenCount, outputTokens: tokenCount }) }),
    z.strictObject({ ok: z.literal(false), code: z.enum(['disabled', 'purpose-disabled', 'unconfigured', 'missing-credential',
      'invalid-credential', 'invalid-request', 'input-too-large', 'busy', 'cancelled', 'timeout', 'http', 'invalid-response',
      'network', 'audit-unavailable', 'configuration-changed', 'closed']), httpStatus: z.number().int().nullable() }),
  ]) }) }),
])

// 整理服务核对发送时的问题顺序，校验需保留审计记录中原有字段次序。
const storedFrame = z.custom<DecisionAuditFrame>(value => frames.safeParse(value).success)

/** 读取独立包保存的判断审计帧。
 * @param event 原生会话事件。
 * @returns 经校验的判断阶段，其他事件返回空值。
 */
export function portableDecisionAuditFrameOf(event: SessionEvent): DecisionAuditFrame | undefined {
  const record = pluginRecordOf(event)
  if (record?.type === recordType) return storedFrame.parse(record.data)
}

/** 在支持实验性插件记录的原版 DSH 中保存判断审计。 */
export class PortableAtlasDecision extends AtlasDecision {
  protected override appendAuditFrame(session: Session, frame: DecisionAuditFrame): SessionSeq {
    return appendPluginRecord(session, recordType, frame)
  }

  protected override auditFrameOf(event: SessionEvent): DecisionAuditFrame | undefined {
    return portableDecisionAuditFrameOf(event) ?? super.auditFrameOf(event)
  }

  protected override async readAuditCheckpoint(session: Session, seq: SessionSeq, signal: AbortSignal): Promise<SessionEvent | undefined> {
    const saved = await super.readAuditCheckpoint(session, seq, signal)
    // 原版可能先完成创建观察器发起的空刷新。读不到确切序号时，在首轮刷新结束后再刷新一次。
    return saved ?? super.readAuditCheckpoint(session, seq, signal)
  }
}
