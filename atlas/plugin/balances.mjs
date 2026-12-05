import { AtlasBalances } from './balances-domain.js'
import { TYPERT } from './balances.typert.js'

/** 在原版 Host 挂载余额服务和调用描述。 */
export default class StandaloneBalances extends AtlasBalances {
  static inject = [...AtlasBalances.inject, 'typert']

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-balances: remote')
  }
}
