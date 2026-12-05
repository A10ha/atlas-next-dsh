import Schema from '@deepseek-ai/schemastery'
import { updateVolatile } from '@deepseek-ai/cosmokit'
import Workbench from './workbench.js'
import { TYPERT } from './workbench.typert.js'
import { Config as WorkspaceConfig } from './workspace-config.js'
import { resolveEntryConfig } from './purge-policy-loader.js'

function inheritWorkspaceLimit(ctx, config) {
  const fiber = ctx.fiber
  const apply = () => {
    const original = ctx.configEditor.entries().find(entry => entry.options.id === 'ui-workspace')
    if (!original?.disabled) return
    const entry = fiber.entry
    const raw = entry?.options.config
    const atlas = typeof raw?.__jsExpr === 'string' ? resolveEntryConfig(entry) : raw
    if (Object.hasOwn(atlas ?? {}, 'recentViewLimit')) return
    const native = resolveEntryConfig(original)
    if (!Object.hasOwn(native ?? {}, 'recentViewLimit')) return
    updateVolatile(config.recentViewLimit, WorkspaceConfig(native).recentViewLimit)
  }
  apply()
  // 等原版 Client 同步器就绪，再在同步前补上未显式覆盖的偏好。
  void fiber.await().then(() => {
    if (fiber.uid !== null) ctx.on('loader/volatile-update', apply, { prepend: true })
  }).catch(error => ctx.logger.debug(error))
}

/** 将素材领域的 RPC 描述绑定到负责持久化的服务实例。 */
export default class AtlasWorkbench extends Workbench {
  static inject = [...Workbench.inject, 'typert', ...(WorkspaceConfig === undefined ? [] : ['configEditor'])]
  static Config = WorkspaceConfig === undefined ? Workbench.Config : Schema.object({ ...Workbench.Config.dict, ...WorkspaceConfig.dict })

  constructor(ctx, config) {
    super(ctx, config)
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-workbench: remote')
    if (WorkspaceConfig !== undefined) inheritWorkspaceLimit(ctx, config)
  }
}
