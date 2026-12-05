import { AtlasCosts } from './costs-domain.js'
import { TYPERT } from './costs.typert.js'
import { portableDecisionAuditFrameOf } from './decision.audit.js'
import { isAuditSession } from './audit-session.js'

/** 用原生会话和经过校验的判断审计统计原版用量。 */
export default class StandaloneCosts extends AtlasCosts {
  static inject = [...AtlasCosts.inject, 'typert', 'remoteAccess']

  constructor(ctx, config) {
    super(ctx, config, { isAuditSession, decisionFrame: portableDecisionAuditFrameOf })
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-costs: remote')
  }

  allowsSession(id) {
    return this.ctx.remoteAccess.allows({ kind: 'session', id })
  }
}
