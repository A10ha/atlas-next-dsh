/** 将状态栏的自动重试间隔提供给浏览器。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { Config, dashboardConfigKey } from './config.ts'

export { Config }
/** @param ctx Host 插件上下文。
 * @param config 已校验的重试间隔。
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => { table.push({ kind: 'global', name: dashboardConfigKey, value: config }) })
}
