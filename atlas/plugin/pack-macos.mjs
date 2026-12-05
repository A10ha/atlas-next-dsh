import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'

const [rcPath, nextPath, output] = process.argv.slice(2)
if (process.argv.length !== 5) {
  throw new Error('Usage: node atlas/plugin/pack-macos.mjs RC_TARBALL ALPHA_TARBALL OUTPUT_ZIP')
}

async function readBundle(path, host) {
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', resolve(path), 'package/package.json'], { encoding: 'utf8' }))
  if (manifest.name !== '@atlas-next/dsh-atlas' || manifest.engines?.dsh !== host
    || manifest.private === true || typeof manifest.dsh?.bundle?.patch !== 'string'
    || !/^\d+\.\d+\.\d+-alpha\.\d+(\.dsh23)?$/u.test(manifest.version)) {
    throw new Error(`Expected an Atlas bundle tarball for DSH ${host}: ${path}`)
  }
  const bytes = await readFile(path)
  return { version: manifest.version, host, bytes, filename: `atlas-next-dsh-atlas-${manifest.version}.tgz`,
    sha256: createHash('sha256').update(bytes).digest('hex') }
}

const [rc, next] = await Promise.all([readBundle(rcPath, '0.2.2-rc.5'), readBundle(nextPath, '0.2.3-alpha.3')])
if (next.version !== `${rc.version}.dsh23`) throw new Error('The two tarballs must be from the same Atlas release')

const folder = `Atlas-Next-DSH-Plugins-${rc.version}-macOS`
const english = `# Atlas-Next plugins for DSH on macOS

English | [中文](README.zh.md)

Atlas adds notes and materials, memory and learning, Agent roles, Skill and MCP management, Bot integration, browser assistance, approvals, usage and Atlas data backup to a DSH Web profile.

## Install

Run \`dsh --version\` and select the matching tarball. The two combinations below were tested on Intel macOS.

| DSH | Required Node | Package |
| --- | --- | --- |
| \`${rc.host}\` | \`>=24.9.0\` | [Default bundle](${rc.filename}) |
| \`${next.host}\` | \`^24.22.3 \\|\\| >=26.13.1\` | [DSH 0.2.3 bundle](${next.filename}) |

Run \`shasum -a 256 -c SHA256SUMS\` in the extracted folder. DSH fetches dependencies from its configured npm registry.

Start DSH with \`dsh --profile web\`. In the browser, open **Plugins → Add plugin** and choose **Install a third-party plugin** when the menu appears. Paste the absolute path to the matching \`.tgz\` file into **Package name or address**, select **Install**, then select **Enable now**. Open **Quick note** or **Memory library** from the sidebar.

For terminal installation, run \`dsh plugin --profile web add ./${rc.filename}\` from the extracted folder, substituting the matching filename for your host. Restart the Web profile after changing it through the CLI.

Use **Plugins → Atlas → Uninstall** to remove the bundle. To remove it from the terminal, quit the Web host and run \`dsh plugin --profile web remove @atlas-next/dsh-atlas\`. Reinstall in the same DSH home to read saved Atlas data.

Install the matching Chromium before using Browser assistant with \`pnpm dlx playwright@1.63.0-alpha-2026-08-31 install chromium\`. The standalone Atlas desktop application provides the separate native note window and whole-application restart recovery. Read the full plugin guide with \`tar -xOf ${rc.filename} package/README.md\`, substituting the matching filename.
`

const chinese = `# Atlas-Next 的 macOS DSH 插件集

[English](README.md) | 中文

Atlas 为 DSH Web profile 提供便签与素材、记忆与学习、Agent 角色、Skill 和 MCP 管理、Bot 接入、浏览器助理、审核、用量及 Atlas 资料备份。

## 安装

运行 \`dsh --version\` 确认宿主版本，选择对应的 tarball。下表两组均已在 Intel macOS 验收。

| DSH | 所需 Node | 安装包 |
| --- | --- | --- |
| \`${rc.host}\` | \`>=24.9.0\` | [默认包](${rc.filename}) |
| \`${next.host}\` | \`^24.22.3 \\|\\| >=26.13.1\` | [DSH 0.2.3 包](${next.filename}) |

在解压目录运行 \`shasum -a 256 -c SHA256SUMS\` 核对文件。DSH 从配置的 npm 注册表获取依赖。

运行 \`dsh --profile web\`。在浏览器打开「插件 → 添加插件」，出现菜单时选择「安装第三方插件」。将对应 \`.tgz\` 文件的绝对路径粘贴到「包名或地址」，点击「安装」，再点「立即启用」。从侧栏打开随手记或记忆库。

通过终端安装时，从解压目录运行 \`dsh plugin --profile web add ./${rc.filename}\`，按宿主版本替换文件名。通过 CLI 修改配置档后重新启动 Web 宿主。

从「插件 → Atlas → 卸载」移除插件。通过终端卸载时，关闭 Web 宿主后运行 \`dsh plugin --profile web remove @atlas-next/dsh-atlas\`。在同一 DSH home 重装可继续读取已保存的 Atlas 资料。

使用浏览器助理前，运行 \`pnpm dlx playwright@1.63.0-alpha-2026-08-31 install chromium\` 安装匹配的浏览器。独立原生便签窗和整应用重启恢复由 Atlas 桌面应用提供。可运行 \`tar -xOf ${rc.filename} package/README.zh.md\` 读取随包说明，按宿主替换文件名。
`

const checksums = [rc, next].map(bundle => `${bundle.sha256}  ${bundle.filename}\n`).join('')
const zip = zipSync({ [folder]: {
  'README.md': strToU8(english),
  'README.zh.md': strToU8(chinese),
  SHA256SUMS: strToU8(checksums),
  [rc.filename]: [rc.bytes, { level: 0 }],
  [next.filename]: [next.bytes, { level: 0 }],
} }, { mtime: new Date(2000, 0, 1) })
await writeFile(output, zip, { flag: 'wx' })
console.log(`${createHash('sha256').update(zip).digest('hex')}  ${resolve(output)}`)
