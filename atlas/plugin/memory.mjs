import Memory from './memory-domain.js'
import AtlasMemoryCompaction from './compaction.js'
import { TYPERT } from './memory.typert.js'

/** 只向实际使用记忆安全压缩器的 Agent 提供可撤回上下文。 */
export default class AtlasMemory extends Memory {
  static inject = [...Memory.inject, 'agentPresets', 'typert']

  constructor(ctx, config) {
    super(ctx, config)
    this.acceptsAgent = agent => ctx.agentPresets.serviceFor(agent, 'compaction') instanceof AtlasMemoryCompaction
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-memory: remote')
  }
}
