import { AtlasChannels } from './channels-domain.js'
import { TYPERT } from './channels.typert.js'

/** 原版通过实时子 Agent 归属路由来自同一 Bot 请求的审批。 */
export default class StandaloneChannels extends AtlasChannels {
  static inject = [...AtlasChannels.inject, 'typert']

  constructor(ctx, config) {
    super(ctx, config, {
      belongsTo(candidate, root) {
        const subagents = ctx.get('subagents')
        if (subagents === undefined) return false
        try { return subagents.rootOf(candidate) === root }
        catch (error) {
          ctx.logger.debug('Could not resolve Bot approval ownership', error)
          return false
        }
      },
    })
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-channels: remote')
  }
}
