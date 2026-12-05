---
description: "通过原生凭据引用按需读取供应商账户余额。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-balances

[English](README.md) | 中文

## 概述

查询供应商账户余额，不改变模型连接、本地用量或共享预算。显式配置响应格式、HTTPS 端点和原生凭据引用。手动刷新；失败后保留上次成功金额并标为过期。未配置和不支持的查询不推算金额。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## 使用本包

Atlas profile 在“模型与供应商”中装配此服务及其控件。`queries` 配置将精确供应商路由 ID 映射到 `adapter`、`endpoint` 与 `credentialRef`。支持 DeepSeek `/user/balance` 和 OpenRouter `/credits` 响应格式。OpenRouter 需要管理密钥。逐个路由选择格式，不自动选择供应商。原生设置仅保存引用，原生凭据服务拥有秘密。重置移除用户覆盖，可能重新显示 profile 提供的查询。

`catalog()` 仅读本地元数据，不发外部请求。`configure()` 使用已观察的设置修订号，不查询余额。`refresh()` 发送鉴权 GET，同路由的并行刷新合并。`cancel()` 中止当前查询。拒绝重定向、内嵌凭据、查询参数及片段。要求 HTTPS，受控测试可使用回环 HTTP。 取消查询保留最近余额、观察时间和真实故障。

通过 profile 配置 `timeoutMs`（默认 6000）、`staleAfterMs`（300000）及 `maxResponseBytes`（65536）。供应商返回的币种分别显示。OpenRouter 剩余额度为远端总额度减远端用量，不减 Atlas 本地账本。保留上次成功时间及失败状态。缓存仅在内存中，重启或更换端点、引用后清除。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

服务使用原生 LLM 路由身份、设置比较并写入和凭据解析。流式响应有大小限制并严格校验格式；错误只暴露稳定代码和可选 HTTP 状态，不暴露响应正文或秘密。每次活动查询拥有中止控制器。配置改变时取消过期请求并丢弃缓存。卸载中止并等待请求结算，包括等待凭据解析的情况；晚到结果不能重新发布。

</details>

<a id="model-experience"></a>
## 模型体验

### 账户余额查询

#### 模型能看到什么

已鉴权的 `atlasBalances` Remote 向供应商设置 UI 提供目录、配置、刷新与取消，不贡献工具或模型消息。

#### Token 影响

读取或刷新余额不发起模型请求，不消耗模型 token。

#### KV Cache 影响

余额查询与设置不修改会话内容或请求前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 余额访问取决于供应商 API 和账户权限；能聊天不代表能查询余额。
- 响应仅支持两种已记录格式，不支持任意脚本或自动发现端点。
- 金额是带时间的供应商报告，不保证实时账单。缓存余额不进入便携备份；查询配置作为原生用户设置备份，凭据需另行恢复。
- 账户余额不执行共享会话预算，本地费用估算也不对账账户余额。

<a id="dev-note"></a>
### 开发备注

无。
