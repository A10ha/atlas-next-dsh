import { AtlasDashboard } from './dashboard-domain.js'
import { TYPERT } from './dashboard.typert.js'
import { isAuditSession } from './audit-session.js'

/** 独立状态页读取当前 profile 已安装的服务。 */
export default class StandaloneDashboard extends AtlasDashboard {
  static inject = [...AtlasDashboard.inject, 'typert']

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-dashboard: remote')
  }

  isAuditSession(header) {
    return isAuditSession(header)
  }
}
