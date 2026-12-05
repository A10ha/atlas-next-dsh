import Learning from './learning-domain.js'
import { TYPERT } from './learning.typert.js'

/** 在原版 Host 注册后台学习服务和配套 RPC。 */
export default class AtlasLearning extends Learning {
  static inject = [...Learning.inject, 'typert']

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-learning: remote')
  }
}
