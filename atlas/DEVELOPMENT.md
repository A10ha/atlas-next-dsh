# Atlas 插件开发

Atlas-Next 以原版 DeepSeek Harness（DSH）上可安装的 bundle 为交付入口。[根 README](../README.md#开发)提供构建步骤，[随包说明](plugin/README.zh.md#构建与安装)提供宿主兼容性和安装方式。

## 目录

| 目录 | 职责 |
| --- | --- |
| [`atlas/plugin/`](plugin/) | npm 清单、配置补丁、Host 和 Client 入口、打包及原版宿主验证脚本。 |
| [`packages/atlas/`](../packages/atlas/README.zh.md) | Atlas 领域服务，例如记忆、素材、角色、Bot 和恢复。 |
| [`packages/client/ui-atlas-*`](../packages/client/) | Atlas 页面、交互、本地化和客户端测试。 |
| [`packages/bundle/atlas-app/`](../packages/bundle/atlas-app/README.zh.md) | 集成版 `atlas` 配置档。桌面窗口与应用恢复依赖相应宿主能力。 |
| [`apps/`](../apps/)、其余 [`packages/`](../packages/README.md)、[构建和工作区配置](../package.json) | 插件共用的 DSH 宿主、构建和测试基础。 |
| [`apps/web/tests/`](../apps/web/tests/README.zh.md)、[`snapshots/sdk/`](../snapshots/sdk/) | Atlas Web 场景和无密钥会话回放，与 DSH 的测试一起运行。 |

打包暂存目录及 tarball 位于 Git 忽略的 `atlas/.local/`。已发布的 tarball 和校验文件见 [GitHub Releases](https://github.com/A10ha/atlas-next-dsh/releases)。

## Git 工作流

- `origin/main` 是 [Atlas 插件公开仓库](https://github.com/A10ha/atlas-next-dsh)的基线。从它创建专题分支，每个分支对应一项可独立验证的改动。
- 如果本地配置了 `upstream`，它指向 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)。升级宿主时，先确认目标发行版的插件接口与依赖，再迁入所需改动。
- 集成版和公开插件版来自两套 Git 历史。迁入旧改动时按功能检查领域服务、客户端、插件装配及测试，再把适用于原版宿主的改动提交到插件专题分支。按变更选取文件与补丁，保留公开插件主线已有的兼容修复。

## 验证

1. 在功能所归属的包内运行定向测试。涉及真实交互或会话记录时，运行对应的 Web 场景或无密钥回放。 [测试说明](../docs/testing.md)
2. 按根 README 构建工作区和 tarball。检查包内清单的 `engines.dsh`、导出与配置，并用对应的原版 DSH 隔离配置档验证安装、启用、冷启动和卸载。宿主验证脚本位于 [`atlas/plugin/`](plugin/)。
3. 通过 `atlas` 配置档或定制桌面宿主的结果单独记录。发布时以实际测试过的原版宿主版本为准。
