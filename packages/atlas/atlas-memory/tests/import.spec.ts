/** 服务模块导入不能提前加载 SQLite 或向 CLI 标准错误写入警告。 */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const execute = promisify(execFile)

it('imports the service without emitting a warning before an index is opened', async ({ onTestFinished }) => {
  const controller = new AbortController()
  const env = { ...process.env, NODE_OPTIONS: '', NODE_NO_WARNINGS: '0',
    TSX_TSCONFIG_PATH: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)) }
  const task = execute(process.execPath, ['--import', import.meta.resolve('tsx/esm'), '--input-type=module', '--eval',
    `await import(${JSON.stringify(new URL('../src/index.ts', import.meta.url).href)})`], { env, signal: controller.signal })
  onTestFinished(async () => { controller.abort(); await Promise.allSettled([task]) })
  const result = await task
  expect(result.stdout).toBe('')
  expect(result.stderr).toBe('')
})
