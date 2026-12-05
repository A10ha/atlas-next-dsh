---
description: "在原生 DSH 应用中使用个人记忆、可复用工作、IM Bot 和成本控制。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-atlas-app

[English](README.md) | 中文

## 概述

保留原生对话、工具、审批和模型设置，同时使用个人记忆、可复用方法、随手记、实体视图、IM Bot 和供应商成本控制。内置 `atlas` 配置档已在共享基础层和 Web 应用层之后选用此层。当前应用恢复点同时保存原生会话、领域记录、角色和受管资源。模型和 Bot 凭据由用户通过现有设置及凭据服务提供。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

Atlas 桌面应用使用名为 `atlas` 的配置档。无需启动 Agent 即可检查其生效组合：

```sh
dsh --profile atlas --dump-config
```

配置档从 DSH 安装中依次加载 `dsh-base`、`dsh-web-app` 和 `dsh-atlas-app`。配置档存储、解析和覆盖规则见[配置档参考](../../boot/app-boot/README.zh.md)。

### 提供的能力

[Atlas 领域](../../atlas/README.zh.md)分别负责记忆和经审阅方法、素材及保留的历史 ToolFlow 数据、Bot 路由和接管、供应商余额、用量和预算，以及当前应用恢复点。原生侧栏中工作区会话在记忆和 Bot 之前，随手记为全局操作。通过「Agent 与工具 → 工具与插件」管理插件。记忆偏好、供应商和恢复位于设置。应用使用 DSH 品牌；可选的 Atlas 品牌包保持禁用。

侧栏的角色配置入口打开统一的[角色与资源配置](../../atlas/atlas-agents/README.zh.md)。编辑角色指令与能力，审阅 AI 建议，管理 Skill/MCP，并打开原生试用会话。聊天、Bot、自动化和委派使用同一预设注册表。当前应用恢复包含已保存角色、资源偏好和受管 Skill 文件。

在 Agent 与工具 → 工具与插件中按需安装 HTML 回答、女娲、设计和 dsh-context。这四个社区插件属于当前配置档，可分别启停、更新和卸载。HTML、女娲和设计提供原生 Skill，dsh-context 提供上下文检查。原生插件市场读取社区目录。包保留各自的设置和辅助文件。安装来源见[升级指南](../../../docs/upgrade-guide/v0.2.2-alpha.2/atlas-external-plugins/guide.zh.md)。

角色选择器提供源码内置的 [Purge 工作模式](../../atlas/atlas-agents/README.zh.md)和[隔离浏览器模式](../../atlas/atlas-browser/README.zh.md)。显式选择 Purge 会提升当前会话权限；`/purge off` 恢复已保存的原值。浏览器模式使用独立浏览器实例及原生截图输出。不包含 WorkBuddy、Univer 或历史会话导入。

此层关闭官方账号集成、Session 上传和产品分析。请在模型与供应商中选择供应商及模型。Atlas 层不设置默认供应商或模型，用户显式选择优先。原生 Session 持久化、工具审批、预设、设置和桌面生命周期仍由 DSH 负责。

设置提供[使用指引](../../client/ui-atlas-guide/README.zh.md)，区分对话前置条件、内置知识管理和可选服务要求。每项主题链接到所属页面并给出验证步骤；指引不修改配置，也不报告实时就绪状态。

后台记忆学习初始为手动模式，未来对话和素材来源均关闭。共用 Jev 连接及其知识/工具用途也在配置前关闭。知识自动入库与受限文件审核需要显式部署阈值；连接测试成功不代表阈值已经校准。[学习](../../atlas/atlas-learning/README.zh.md)、[决策](../../atlas/atlas-decision/README.zh.md)和[文件审核](../../atlas/atlas-approval/README.zh.md)包分别拥有这些策略。

[顶部状态仪表](../../client/ui-atlas-dashboard/README.zh.md) 在各主页面显示真实配置和已观察到的活动，不要求配置所有可选服务，也不自动测试连接。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

[`cordis.patch.yml`](cordis.patch.yml) 禁用账号、上传、分析和 Atlas 品牌条目，再插入 Atlas Host 与 Client 包。DSH 官方品牌条目沿用构建配置档策略；本地构建使用原生 DSH 回退呈现。补丁提供有界记忆召回、渠道连接和备份文档大小的部署值；各设置由所属包说明。后续配置档补丁会完整替换目标条目的配置，因此覆盖时必须保留其余必填字段。

bundle 的启动准备模块在插件打开数据前应用待恢复内容。profile 启动器在启动成功后提交，失败后回退替换。

Atlas 受管角色使用[记忆感知压缩提供方](../../atlas/atlas-memory/README.zh.md)。它从辅助摘要中排除可撤销的召回记忆，压缩事务及取消仍由 DSH 负责。[Atlas 远程调用装配](../../client/ui-atlas-remotes/README.zh.md)在此组合中通过已鉴权的 Gateway 挂载领域客户端。可选 LiveShare 中的领域方法仅所有者可访问。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

以下页面分别说明组合中的能力及其扩展的原生机制。

- [Atlas 领域索引](../../atlas/README.zh.md)——能力归属和包参考。
- [Web 应用 bundle](../web-app/README.zh.md)——原生应用界面。
- [应用启动](../../boot/app-boot/README.zh.md)——配置档层与配置覆盖。
- [Atlas 数据恢复](../../atlas/atlas-recovery/README.zh.md)——当前应用恢复及排除项。

-----

<a id="model-experience"></a>
## 模型体验

### 组合后的请求

#### 模型看到什么

各已挂载领域负责自己的工具、带来源上下文和请求变更。`cordis.patch.yml` 本身不添加提示文本；记忆、工作台和渠道包参考说明各自的模型可见行为。

#### Token 影响

补丁本身不增加 token。启用的领域能力和原生工具决定各请求的内容及用量。

#### KV Cache 影响

本 bundle 不添加请求前缀。挂载的包负责上下文替换、预设选择及由此产生的缓存失效。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

此组合依赖各挂载包的配置和数据策略。

- 配置档覆盖会完整替换条目配置；遗漏必填设置可能导致插件无法激活。
- 模型提供方和真实渠道账号需要用户提供凭据；它们的可用性不由此 bundle 控制。
- Atlas 恢复包含原生 Session 和受管资源；凭据、已安装插件代码和外部文件单独处理，不导入历史 Atlas 领域包。
- 内置配置档选用本地 bundle；本检出不提供已确认可用的公共注册表安装路径。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
