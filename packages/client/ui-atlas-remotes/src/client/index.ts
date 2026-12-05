/** 为当前 Atlas 客户端挂载领域远程客户端。 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import agentsRemote from '@deepseek-ai/dsh-atlas-agents/remote'
import approvalRemote from '@deepseek-ai/dsh-atlas-approval/remote'
import balancesRemote from '@deepseek-ai/dsh-atlas-balances/remote'
import channelsRemote from '@deepseek-ai/dsh-atlas-channels/remote'
import costsRemote from '@deepseek-ai/dsh-atlas-costs/remote'
import dashboardRemote from '@deepseek-ai/dsh-atlas-dashboard/remote'
import decisionRemote from '@deepseek-ai/dsh-atlas-decision/remote'
import learningRemote from '@deepseek-ai/dsh-atlas-learning/remote'
import memoryRemote from '@deepseek-ai/dsh-atlas-memory/remote'
import recoveryRemote from '@deepseek-ai/dsh-atlas-recovery/remote'
import workbenchRemote from '@deepseek-ai/dsh-atlas-workbench/remote'

export type {} from '@deepseek-ai/dsh-atlas-agents/remote'
export type {} from '@deepseek-ai/dsh-atlas-approval/remote'
export type {} from '@deepseek-ai/dsh-atlas-balances/remote'
export type {} from '@deepseek-ai/dsh-atlas-channels/remote'
export type {} from '@deepseek-ai/dsh-atlas-costs/remote'
export type {} from '@deepseek-ai/dsh-atlas-dashboard/remote'
export type {} from '@deepseek-ai/dsh-atlas-decision/remote'
export type {} from '@deepseek-ai/dsh-atlas-learning/remote'
export type {} from '@deepseek-ai/dsh-atlas-memory/remote'
export type {} from '@deepseek-ai/dsh-atlas-recovery/remote'
export type {} from '@deepseek-ai/dsh-atlas-workbench/remote'

/** Atlas 远程客户端依赖已建立的网关服务。 */
export const inject = ['remote']

/**
 * 在 Atlas 插件实例存续期间提供各领域远程调用。
 * @param ctx 拥有远程客户端注册的 Cordis 上下文。
 */
export async function apply(ctx: Context): Promise<void> {
  for (const contribution of [
    agentsRemote, approvalRemote, balancesRemote, channelsRemote,
    costsRemote, dashboardRemote, decisionRemote, learningRemote,
    memoryRemote, recoveryRemote, workbenchRemote,
  ]) {
    await ctx.remote.$mount(contribution)
  }
}
