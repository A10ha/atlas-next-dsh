import { isDeepStrictEqual } from 'node:util'
import { AtlasApproval } from './approval-domain.js'
import { TYPERT } from './approval.typert.js'
import { appendFileReviewAudit, fileReviewAuditOf } from './approval-record.js'
import { fileReviewEffects } from './reviewed-fs-tools.js'

/** 独立候选包沿用原版工具流水线和会话存储。 */
export default class PortableAtlasApproval extends AtlasApproval {
  static inject = [...AtlasApproval.inject, 'typert']

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-approval: remote')
  }

  appendAudit(session, frame) {
    return appendFileReviewAudit(session, frame)
  }

  matchesAudit(stored, frame) {
    return isDeepStrictEqual(fileReviewAuditOf(stored), frame)
  }

  async readAuditCheckpoint(session, seq, signal) {
    const event = await super.readAuditCheckpoint(session, seq, signal)
    return event ?? super.readAuditCheckpoint(session, seq, signal)
  }

  guardDecision(exec) {
    const denial = this.ctx.tools.checkGuards(exec)
    if (denial !== undefined) return { kind: 'deny', ...denial }
  }

  async effectsOf(exec, signal) {
    signal.throwIfAborted()
    const tools = this.ctx.tools
    const tool = typeof tools.executable === 'function' ? tools.executable(exec.name, exec.agent, exec.toolSet)
      : tools.get(exec.name, exec.agent)
    // 新版复查本轮声明的定义，替换后的工具必须重新进入原生准入。
    if (tool === undefined || exec.toolStep?.declares(tool) === false) return
    const effects = await tool[fileReviewEffects]?.(exec.arguments, exec)
    signal.throwIfAborted()
    if (effects === undefined) return
    Object.freeze(effects.data.policy.additionalWritableRoots)
    Object.freeze(effects.data.policy)
    Object.freeze(effects.data)
    Object.defineProperty(exec, 'effects', { value: Object.freeze(effects) })
    return super.effectsOf(exec, signal)
  }
}
