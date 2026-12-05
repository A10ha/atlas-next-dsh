/** 通过页面初始化数据传递侧栏布局配置。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { type Config, SIDEBAR_CONFIG_GLOBAL } from './config.ts'

export { Config } from './config.ts'

/** 发布经过校验的部署选择。 @param ctx Host 上下文。 @param config 布局配置。 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: SIDEBAR_CONFIG_GLOBAL, value: config })
  })
}
