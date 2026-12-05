import PluginRegistryProbe from '@deepseek-ai/dsh-client-ui-plugin-manager'
import { TYPERT } from '@deepseek-ai/dsh-client-ui-plugin-manager/typert'

/** 界面嵌入 Agent 与工具时保留原版的注册表探测。 */
export default class AtlasPluginRegistryProbe extends PluginRegistryProbe {
  static inject = ['typert']

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT))
  }
}
