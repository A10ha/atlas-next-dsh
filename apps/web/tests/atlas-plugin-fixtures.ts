/** Atlas 的社区插件验收使用 Web 测试锁定的包。 */
import { realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'

/** 社区插件作为配置档安装夹具使用，桌面安装包不依赖这些包。 */
export const communityPlugins = ['answer-me-with-html', 'huashu-nuwa', 'huashu-design', 'dsh-context'] as const

const require = createRequire(import.meta.url)

/**
 * @returns 社区插件的本地包目录和启用状态。
 */
export async function communityPluginFixtures(): Promise<{ dir: string; enabled: true }[]> {
  return Promise.all(communityPlugins.map(async name => ({
    dir: await realpath(dirname(require.resolve(`${name}/package.json`))), enabled: true,
  })))
}
