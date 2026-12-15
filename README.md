# Atlas-Next · DeepSeek Harness 插件集

给 DeepSeek Harness 加上可追溯的记忆库、素材与随手记、Agent 和 Bot 管理。Atlas-Next 作为插件装入现有 DSH 配置档，沿用原生会话、模型和工具审批。

## 主要能力

- **记忆与做法**：按个人、项目或会话保存原文、事实、偏好和做法，查看来源、时序与实体关系。确认后可参与召回，也可修订、停用或撤回。
- **随手记与素材**：记录图文和文件引用，收藏对话回答并回到原消息。可直接保存原句为记忆，也能将素材整理成待审核候选。
- **Agent 与工具**：管理角色、Skills、MCP 以及插件。在自动化任务中选择角色，按需使用隔离浏览器、追问建议和 Jev 审核。
- **Bot 与会话**：支持微信、QQ、企业微信和 ABP 接入。查看投递结果，接管原生会话，并按工作区、消息类型和时间搜索历史。
- **状态与备份**：查看模型连接或目录状态、Token 用量和参考费用。导出记忆、素材与受管配置，迁移到另一个 DSH 配置档。

## 安装

预发布版 `0.1.0-alpha.64` 匹配原版 DSH `0.2.2-rc.5`，在 Intel macOS 上验收。先用 `dsh --version` 确认宿主版本，再下载安装包。 [下载安装包](https://github.com/A10ha/atlas-next-dsh/releases/download/v0.1.0-alpha.64/atlas-next-dsh-atlas-0.1.0-alpha.64.tgz) · [SHA-256 校验文件](https://github.com/A10ha/atlas-next-dsh/releases/download/v0.1.0-alpha.64/SHA256SUMS)

在原版 DSH 按「插件 → 添加插件」安装下载的文件，随后选择「立即启用」。也可以使用 CLI 安装到 Web 配置档。

```sh
dsh plugin --profile web add ./atlas-next-dsh-atlas-0.1.0-alpha.64.tgz
dsh --profile web
```

桌面配置档使用已初始化的 `desktop`，通过 App 随附的 `dsh` 执行同样的安装命令。升级前退出桌面 App，再安装与宿主版本匹配的新包。安装后从「Agent 与工具 → 工具与插件」管理 Atlas。

在原有配置档卸载后，资料仍保存在原 DSH home。用相同配置档和 home 重装即可读回。独立 macOS 随手记窗口需要桌面宿主窗口接口。整应用重启恢复由集成版宿主提供。 [完整使用与兼容性说明](https://github.com/A10ha/atlas-next-dsh/blob/main/atlas/plugin/README.zh.md)

## 开发

`main` 是插件开发主线。源码保留 Atlas 领域、客户端以及构建所需的 DSH 工作区代码。准备 Node.js 24.9 或更高版本，以及 pnpm 11.28.5。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
node atlas/plugin/build.mjs
```

构建脚本输出可安装的预构建 tarball 路径。目录职责、分支和测试入口见[插件开发说明](atlas/DEVELOPMENT.md)。 [Issues](https://github.com/A10ha/atlas-next-dsh/issues) · [Releases](https://github.com/A10ha/atlas-next-dsh/releases)

## 许可证

MIT。 [LICENSE](https://github.com/A10ha/atlas-next-dsh/blob/main/LICENSE)
