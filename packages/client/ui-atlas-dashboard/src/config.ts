/** 状态检查失败后的自动重试间隔。 @module */
import z from '@deepseek-ai/schemastery'

/** Host 发布并由浏览器读取的仪表盘配置。 */
export const dashboardConfigKey = '__dshAtlasDashboardConfig'
/** 可配置状态栏再次检查供应商的间隔。 */
export interface Config {
  /** 检查失败后再次读取目录的等待时间，以毫秒计。 */
  readonly retryIntervalMs: number
}
/** 校验自动重试间隔。 */
export const Config: z<Partial<Config>, Config> = z.object({ retryIntervalMs: z.natural().min(1000).max(2_147_483_647).default(60_000) })
