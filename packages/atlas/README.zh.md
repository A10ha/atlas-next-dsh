---
description: "Atlas 的个人记忆、可复用工作、渠道 Bot、成本和当前应用恢复。"
kind: "package-group"
---

# atlas/ — 个人 Agent 领域

[English](README.md) | 中文

## 概述

跨对话保存经审阅的个人知识，复用方法及工作流，并将渠道 Bot 连接到原生 DSH Agent。跟踪实际用量和预算，再将 Atlas 自有数据与对话日志分别备份。以下各包负责自己的数据和用户控制；Atlas 应用 bundle 组合它们的 Host 服务及 Client 工作台。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

按所需能力及其持久数据的归属选择包。

| 包 | 职责 |
|---|---|
| [atlas-agents](atlas-agents/README.zh.md) | 受管角色、AI 草稿、Skill 来源与 MCP 服务 |
| [atlas-browser](atlas-browser/README.zh.md) | 显式浏览器模式与隔离的原生 Playwright 会话 |
| [atlas-memory](atlas-memory/README.zh.md) | 带作用域和证据的记忆及经审阅的可复用方法 |
| [atlas-learning](atlas-learning/README.zh.md) | 自愿开启的增量提炼与知识审核准入 |
| [atlas-decision](atlas-decision/README.zh.md) | 共用 Jev Choice 连接与持久决策审计 |
| [atlas-approval](atlas-approval/README.zh.md) | 当前会话内受约束原生文件变更的语义审核 |
| [atlas-workbench](atlas-workbench/README.zh.md) | 随手记、素材及保留的历史 ToolFlow 数据 |
| [atlas-channels](atlas-channels/README.zh.md) | 四平台适配器、路由、身份和桌面接管 |
| [atlas-costs](atlas-costs/README.zh.md) | 价格版本、实际用量和共享预算准入 |
| [atlas-balances](atlas-balances/README.zh.md) | 通过原生凭据引用按需查询供应商余额 |
| [atlas-recovery](atlas-recovery/README.zh.md) | 当前应用恢复点、自动本地备份与重启恢复 |

<a id="related-documentation"></a>
## 相关文档

各领域扩展现有执行和存储机制；Atlas 特有行为由各包参考负责说明。

- [Atlas 子系统](../../docs/subsystems/atlas.zh.md)——五个领域的公开类型与服务 API。
- [Atlas 应用 bundle](../bundle/atlas-app/README.zh.md)——配置档组合及 Client 工作台。
- [原生 Agent 和 Session 核心](../../docs/subsystems/core.zh.md)——执行归属和生命周期。
- [原生存储](../../docs/subsystems/storage.zh.md)——领域持久存储。
- [架构](../../docs/architecture.zh.md)——DSH 服务和扩展点。

<a id="dev-note"></a>
## 开发备注

无。
