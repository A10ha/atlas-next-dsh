import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import { mountPolicy } from './purge-policy-loader.js'

/** 仅在已准入的前台执行内应用临时权限，保留原版的持久覆盖查询。 */
class PurgeSandboxPolicy extends SandboxPolicyService {
  supportsAtlasPurge = true

  constructor(ctx, config) {
    super(ctx, config)
    this.owner = ctx
  }

  resolve(request = {}) {
    if (request.mode === undefined && this.owner.get('atlasPurge')?.allowsExecution(request.session)) {
      return super.resolve({ ...request, mode: 'danger-full-access' })
    }
    return super.resolve(request)
  }
}

export const inject = ['configEditor']
export function apply(ctx) { return mountPolicy(ctx, 'sandbox-policy', PurgeSandboxPolicy) }
