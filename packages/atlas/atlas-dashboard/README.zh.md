---
description: "读取 Atlas 当前配置和活动，不探测可选服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-dashboard

[English](README.md) | 中文

## 概述

Atlas 仪表盘从记忆、学习、判断、资源、Bot 和恢复模块汇总轻量只读事实，并提供调用者可访问的运行会话标识以统计后台活动。实际操作和失败仍由各所属模块负责。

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

Atlas bundle 与现有所属模块一起安装本服务。`atlasDashboard.snapshot()` 读取当前事实，`atlasDashboard.watch(signal)` 发送初始快照与合并更新。所有者可通过 `checkModel(provider, model)` 检查已保存的路由。DeepSeek 官方 API 检查鉴权及账户可用性，其他路由读取所属适配器的模型目录。结果标明检查类型及结果。`modelCheckIntervalMs` 默认 60 秒，不同窗口共用近期结果。`modelCheckTimeoutMs` 默认 10 秒。

独立 bundle 使用适配所装宿主的审计会话识别规则。辅助模型调用不计入运行中的会话数量。

某个事实读取失败时，仅该项标记为不可用，其他事实仍可使用。快照包含数量、模式、时间、范围内向量覆盖和编码任务进度，不包含凭据、网络端点和业务内容。会话范围编码、学习活动和运行 Agent 均按照调用者的 Remote 访问策略过滤。 分类摘要包含任务身份、状态、检查及应用计数；会话范围按调用方权限过滤，内部模型会话不重复计入后台会话。

-----

<a id="understand-the-implementation"></a>
## 实现方式

<details>
<summary>内部实现 — 点击展开</summary>

[index.ts](src/index.ts) 订阅所属模块通知，不创建轮询定时器或持久状态。记忆读取不清理向量缓存、不复制知识目录；恢复读取不列出备份内容。模型观测只在内存保留可访问会话的最近请求结果、时间和活动。MCP 汇总包含服务显示名与分类失败原因，统计各启用服务的当前 Agent 连接，并单独报告测试结果。Bot 的连接与回复暂停彼此独立。取消观察只释放观察者。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

[配套状态组件](../../client/ui-atlas-dashboard/README.zh.md)定义另一侧的职责。

-----

<a id="model-experience"></a>
## 模型体验

### 实时状态读取

#### 模型看到的内容

`atlasDashboard.checkModel(provider, model)` 读取官方账户可用性或供应商模型目录，不发送会话内容。

#### Token 影响

状态检查不消耗推理 Token。

#### KV Cache 影响

状态检查不发起模型请求，对 KV 缓存无影响。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 已配置表示存在已保存的配置；只有所属模块实际观察到的连接结果才能确定连接状态。
- 可读取的目录说明模型是否列出，推理结果由实际对话请求提供。
- 汇总不承载记忆、消息、工具或备份正文。

<a id="dev-note"></a>
### 开发备注

无。
