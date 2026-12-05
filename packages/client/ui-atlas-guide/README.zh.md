---
description: "查看 Atlas 各项能力的配置要求与验证步骤。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-guide

[English](README.md) | 中文

## 概述

从设置打开使用指引，查看对话、记忆及可选服务需要哪些配置。按主题前往已有配置页面，并验证实际结果。指引区分对话前置条件、内置数据管理与可选连接；阅读不会配置或启用服务。

## 目录

- [使用方式](#use-this-package)
- [实现方式](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

Atlas bundle 将本插件与原生语言、布局及设置服务一起挂载。它没有配置字段。设置 → 使用指引在现有设置壳中显示内容，侧栏不提供指引入口。中英文随应用语言切换。

先配置模型连接和工作目录，再查看需要启用的能力。主题包括手工知识管理、语义准备、学习、方法、Jev 判断、角色与资源、Bot、自动化、用量和恢复。每项主题提供要求、验证步骤和前往已有页面的按钮。从设置跳到功能页时，先关闭设置弹窗再导航。

原版 DSH 的独立包指引说明 Jev 知识与文件审核，以及如何使用 Atlas 备份迁移资料。主面板可直接跳转。设置类主题会列明从账户菜单进入后选择的栏目。

指引说明要求，不查询就绪状态。它不读取凭据、不保存配置、不启用权限、不测试连接、不开始准备，也不发起模型请求。实际可用状态和错误由功能页负责。指引在原生设置壳内滚动，也适配 390px 窗口。

-----

<a id="understand-the-implementation"></a>
## 实现方式

<details>
<summary>内部实现 — 点击展开</summary>

[index.ts](src/client/index.ts) 通过已有插槽提供设置页面及图标。[Guide.tsx](src/client/Guide.tsx) 展示步骤和原生折叠内容；[topics.ts](src/client/topics.ts) 将跳转限定在已有目标。语言字典拥有全部产品文案。插件 fiber 释放时移除注册和字典。本插件不声明服务、持久状态或 Remote 接口。

主题折叠项使用共享的[键盘焦点规则](../../../docs/web-styling.zh.md)，遵循应用对指针输入焦点环的抑制。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

各功能所属模块定义具体配置和可用条件。

- [Atlas 产品组合](../../bundle/atlas-app/README.zh.md) — 正式应用配置档。
- [记忆](../../atlas/atlas-memory/README.zh.md) — 知识与语义准备。
- [学习](../../atlas/atlas-learning/README.zh.md) — 未来来源权限和准入。
- [判断](../../atlas/atlas-decision/README.zh.md) — 独立 Jev 服务。
- [角色与资源](../../atlas/atlas-agents/README.zh.md) — Skill 与 MCP。

-----

<a id="model-experience"></a>
## 模型体验

### 指引导航

#### 模型看到的内容

指引不贡献模型输入，按钮只发出 `settings/open` 或通过 `layout.selectPanel` 选择页面，不启动目标页面的操作。

#### Token 影响

为零；阅读要求和页面导航不发起模型请求。

#### KV Cache 影响

无；指引不构建供应商请求，也不改变请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

指引依赖 Atlas 产品组合中的已有目标。

- 配置要求属于说明，不是实时就绪评估。连接测试和实际操作必须在各自所属页面执行。
- 自定义组合删除目标时，也需要移除或调整对应指引主题。没有专用指引字典的语言使用语言服务的英文回退。

<a id="dev-note"></a>
### 开发备注

无。
