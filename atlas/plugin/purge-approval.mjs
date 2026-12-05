import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { mountPolicy } from './purge-policy-loader.js'

/** 沿用原版「不请求审批」语义，显式要求审批的工具仍不会被放行。 */
class PurgeApproval extends ApprovalService {
  supportsAtlasPurge = true

  constructor(ctx, config) {
    super(ctx, config)
    this.owner = ctx
  }

  effectivePolicy(session) {
    return this.owner.get('atlasPurge')?.allowsExecution(session) ? 'never' : super.effectivePolicy(session)
  }
}

export const inject = ['configEditor']
export function apply(ctx) { return mountPolicy(ctx, 'approval', PurgeApproval) }
