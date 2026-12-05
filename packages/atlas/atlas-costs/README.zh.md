---
description: "监测原生会话 token 用量，并为备份和显式账本部署保留历史 Atlas 账目。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-costs

[English](README.md) | 中文

## 概述

Atlas 产品使用 `mode: monitor` 从原生 Session 结算事件读取 token 用量，允许保存版本化参考价格供客户端明确估算，不生成费用账目、不执行共享预算准入，也不改变模型请求。历史账目保留备份与恢复能力。显式账本部署仍可使用参考价格与预算 API。

## 目录

- [使用本包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

将本服务与 LLM、Agents、Sessions、Session persistence 和 storage-domain 一起挂载。Atlas bundle 选择 `mode: monitor`；默认 `ledger` 保留已有显式组合。

| 配置 | 默认值 | 含义 |
|---|---|---|
| `mode` | `ledger` | `monitor` 读取原生用量，并接受参考价格，历史调用、预算和对账只读 |
| `monitorMaxSessions` | 200 | 每次查询最多读取的会话数，按创建时间从新到旧选择 |
| `monitorMaxSessionBytes` | 8 MiB | 每个会话持久文件的最大物理字节数 |
| `monitorMaxTotalBytes` | 32 MiB | 每次查询读取的持久文件总物理字节数 |
| `monitorMaxEvents` | 100,000 | 每个会话最多解码参与统计的事件数 |
| `pricingCatalogUrl` | `https://models.dev/api.json` | 公开基础文本定价目录 |
| `pricingExchangeUrl` | `https://api.frankfurter.dev/v2/rate/USD/CNY` | 带日期的 USD/CNY 参考报价 |
| `pricingTimeoutMs` | 15,000 | 每个公开请求及正文读取的期限 |
| `pricingMaxResponseBytes` | 32 MiB | 每个公开 JSON 响应的最大字节数 |
| `pricingSyncIntervalMs` | 86,400,000 | 开启自动同步后的间隔 |

`usage` 接收包含起点的 `since`（或 `null`）、不包含终点的 `until`，以及用于本地日期分组的 UTC 分钟偏移。可选 `interval: hour` 同时返回真实小时结算；省略或选择 `day` 时保留每日输出。`requests` 按时间降序返回每次自有结算的 Session ID、事件序号、时间、供应商、模型、Token 类别及完成/中断状态；`prices` 返回已保存的参考版本，客户端使用供应商/模型最新单价进行明确标注的回溯估算，不改写历史调用。查询先 flush 原生会话写入，再读取持久日志，不把消息正文复制到第二份存储。助手消息和失败、重试 attempt 各自使用最后一份完整用量。输入、缓存读取、缓存写入与输出互不重叠；推理已包含在输出中。fork 继承前缀只提供路由上下文，不重复增加调用数。子 Agent 会话只统计自己的调用。

可选的 `scope: learning` 筛选记忆提炼、回答反馈、做法整理与验证、实体分类和 Jev 知识复核。归类依据日志中的消息来源与成对的复核审计事件。全部用量包含这些结算。

报告分别给出已知 Token 小计与用量缺失的调用数。超过会话数量、物理字节或解码事件上限的会话被省略并计数；读取失败的会话另行计数。包含省略或失败的报告明确标为部分结果。不能报告物理文件大小的后端会被省略，不进行没有大小限制的读取。扫描结果不能确立账单费用，也不能代表保留的原生 Session 日志之外的用量。

`watchUsage` 发送初始失效通知和后续原生调用结算通知，不传输提问、回答或账户凭据。指定 `sessionId` 时只刷新和读取该会话。手动刷新也能观察此 Host 之外的变更。取消查询或卸载服务会停止未完成读取并释放句柄。

历史备份与恢复保留已有账本 schema 和冲突规则。`monitor` 启动时不转换历史 pending 金额，也不应用已保存预算；恢复仍按既有规则将中断的 pending 记录转为未知。新增预算和对账写入以 `ATLAS_USAGE_MONITOR` 拒绝；`addPrice` 在两种模式均可追加经过校验的参考版本。显式 `ledger` 部署继续支持原子估算预留准入、历史参考价格、未知费用对账和原有备份格式；预留只是估算，不能保证最终账单金额。

`syncPricing` 先取得 [models.dev](https://models.dev/) 基础文本价格及带日期的 [Frankfurter](https://frankfurter.dev/) USD/CNY 报价，再原子保存人民币参考价格。`configurePricing` 持久保存自动同步偏好，默认关闭；开启后立即同步，后续按部署间隔检查，启动时也补充已到期任务。`cancelPricing` 停止进行中的同步。失败保留旧价格及最近成功报价。网络请求仅获取公开目录和固定货币对，不发送 Session 数据或凭据。

优先匹配完全一致的供应商和模型 ID。自定义路由遇到同名 DeepSeek 模型时，取 DeepSeek 目录同 ID 的参考价；其他模型只自动匹配全局唯一的 ID。别名和歧义模型可通过 `pricingCatalog` 明确绑定来源。手动价格持续生效，直到用户明确绑定自动来源；之后再次手动编辑会恢复手动优先。`CostLedger.pricing` 单独保存可选偏好、来源选择、最近同步参考价及汇率信息，不改写历史手工价格和调用，备份与恢复保留这些状态。`UsageReport.prices` 合并有效参考价格，`pricing` 报告进行中任务、最近成功时间、未匹配路由和失败。目录缺少的缓存价格保持未知，使用这些 Token 类别的调用仍不计价；不包含阶梯和长上下文附加费。`watchUsage` 也在定价变化时通知失效。

-----

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>展开实现细节</summary>

[`usage.ts`](src/usage.ts) 将持久结算事件折叠为有限报告。每个读取句柄的 `inheritedEventCount` 避免 fork 重复计算既有调用。无论解码、取消或聚合是否失败，读取句柄都会关闭。监测模式不注册 `llm/stream` 观察。保留的 `atlas_costs` 领域拥有历史备份数据；只有显式账本模式注册准入和结算 effects。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### 原生用量监测

#### 模型看到的内容

`atlasCosts.usage()` 读取选定的本地时间范围，`atlasCosts.watchUsage()` 通知原生结算变化；两者都不提交模型请求。 没有新增提示段、工具定义或模型消息，监测只读取现有 Session 事件。显式账本模式仍可通过既有预算失败拒绝模型调用。

#### Token 影响

监测不发起模型请求，也不增加上下文 token。没有原生助手结算事件的独立辅助调用和向量请求不在报告中。

#### KV Cache 影响

监测不改写请求消息、工具或已有历史，不使 Provider 缓存失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 报告涵盖保留的原生 Session 日志，不涵盖历史账本金额或其他应用。被移除的日志不能从旧账本重建。
- 扫描上限可能省略近期有活动的旧会话，此时报告为部分结果。物理字节上限不等于解压内存大小，因此同时限制解码事件数。
- 实时更新反映已结算调用，不显示生成过程中的 token 增量。结算前进程丢失可能没有可观察用量。
- 远端余额仍由 [atlas-balances](../atlas-balances/README.zh.md) 单独提供。公开价格与每日参考汇率只用于估算，不代表供应商账单。

<a id="dev-note"></a>
### 开发备注

无。
