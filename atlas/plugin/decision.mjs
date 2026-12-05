import { PortableAtlasDecision } from './decision.audit.js'
import { TYPERT } from './decision.typert.js'

/** 在原版 Host 注册判断服务和配套 RPC。 */
export default class AtlasDecision extends PortableAtlasDecision {
  static inject = [...PortableAtlasDecision.inject, 'typert']

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-decision: remote')
  }
}
