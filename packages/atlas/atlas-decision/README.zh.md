---
description: "为 Atlas 知识与工具独立策略提供有界、可审计的 Jev 判断。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-decision

[English](README.md) | 中文

## 概述

为知识和工具消费者提供同一个 TypeSafe Jev 连接。服务返回有限 Choice 选项的概率和原生 Session 审计身份，不确认知识、不批准工具，也不改变资源访问。消费者独立按当前准入策略校验已审计事实；本服务不决定执行或知识生效。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用此包

服务与原生 sessions、agents、settings、credentials 及 session persistence 组合。连接及两种用途默认关闭，不选择端点、模型或凭据。配置完整的 `/v1/systemone` 端点、模型 ID、原生凭据引用和需要的用途。官方服务要求 `jev-1.14.0` 之类的固定版本；本机回环服务也接受 `tev1:0.8b` 等明确的 Tev1 规格标签，无需认证时可不填凭据引用。拒绝 `jev-latest`、`jev-preview`、`tev1:latest` 等移动别名。远端服务要求 HTTPS 和凭据，本机回环支持 HTTP。配置不保存 API 密钥，由原生 Settings 持久化；自动生成表单保持隐藏，供功能自身的连接界面展示。

`evaluate(request, context)` 绑定稳定请求 ID、用途、策略版本、完整状态及独立问题。每个 Choice 都包含明确的 `abstain` 选项。调用者提供原生存活 Session 和可选取消信号；已有打开 turn 时在该 turn 审计，否则服务创建专用 Session 并关闭其 turn。输入与结果都通过原生持久检查后才返回成功。审计失败时事实不能供自动消费者使用；返回的是概率与用量，不是批准。

`readAudit({ sessionId, id })` 异步读取原生持久日志，返回唯一成功请求与结果的配对及序号。重复身份、未完成配对、失败结果及无效概率分布返回 null。读取历史不会赋予当前配置下的使用许可：消费者准入前仍需检查用途、来源许可、确切目标、策略与连接版本。

Host 消费者在最终同步准入检查中使用 `canUse({ purpose, revision })`，并用 `withUse(request, operation)` 包住完整操作，包括最后的异步持久提交。连接保存立即撤销旧许可并取消其信号，然后等待已接纳操作完成才结束保存。保存失败保持旧许可撤销，直到新的成功保存；卸载同样等待已接纳操作完成。消费者回调应在修改前观察取消并返回实际结果，已经提交的结果不会被重新标为取消。直接编辑原生设置会在观察到变更时撤销许可，并要求经过服务成功保存后才恢复使用；由服务的 `configure` 路径负责等待提交完成。

连接测试只发送固定合成样例，不开启连接或任一用途。取消只针对一个在途请求；插件关闭时中止并等待所拥有请求结束。保存设置不发送样例或用户内容。超时、并发、请求/响应字节及问题/选项容量均为可校验的部署配置。不截断、不排队，也不自动重试。远端操作停止后的最终审计等待另受同一超时上限约束。 普通取消保留共享连接事实，测试取消单独返回本次标记；超时和审计失败继续可见。

配置、活动请求或已观察到的测试结果改变时，`atlas-decision/status-changed` 通知观察者。观察状态不发起 Jev 请求。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

[types.ts](src/types.ts)定义共享 API 以及必读的 `atlas-decision/requested`、`atlas-decision/settled` Session 记录。[index.ts](src/index.ts)拥有凭据、原生设置、turn 选择、取消与持久审计；[protocol.ts](src/protocol.ts)直接实现官方 JSON 协议，不注册聊天 provider。旧 reader 遇到未知必读事件时拒绝解释，不能静默丢弃审计。输入记录能重建除 Authorization 外的完整模型请求。

配置校验以 `atlas-decision/settings-invalid` 返回具体字段，不包含输入值。客户端保留草稿并本地化字段错误。

Provider 在配置凭据时以 Bearer 认证调用 `POST /v1/systemone`，使用具名 `choice` 问题。只接受 HTTP 200、匹配的固定模型、准确的答案与选项键、有限归一化概率和符合官方公式的 Choice confidence。不跟随重定向；输入与响应有字节上限，响应原文和上游诊断不进入错误或审计。如果提供的状态、问题正文或标签含本次解析的连接凭据，拒绝处理。消费者仍需排除其他秘密，并取得发送这些内容的许可。

官方参考：[System One API](https://docs.typesafe.ai/api/system-one)、[JavaScript SDK](https://docs.typesafe.ai/sdk/javascript)、[模型版本](https://docs.typesafe.ai/models)、[置信度](https://docs.typesafe.ai/confidence)、[Ollama 本机判断](https://docs.ollama.com/capabilities/decision)。Jev 是结构化决策模型，不宣称是小参数聊天模型。Choice confidence 表示相对均匀分布的集中程度，不是操作安全概率；服务不虚构 Noul confidence 字段。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### 结构化判断

#### 模型能看到什么

获明确许可的 `state` 和独立 Choice 问题进入 Jev。各问题判断同一状态，不能读取同批其他问题的答案。普通聊天提示和 provider 不变。

#### Token 影响

Jev 可提供输入与输出用量，缺少的计数保持 null；请求及结果审计记录确切模型。受控协议测试不能证明真实 Jev 质量或付费服务可用性。

#### KV Cache 影响

不改变普通 DSH 聊天提示前缀。Jev 使用独立协议，本包不承诺供应商缓存行为。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 只支持文本状态和 Choice 问题，未实现 Score、Noul、图片、模型别名及通用聊天降级。协议校验不代表模型准确率或语言质量保证。
- 审计原文遵循原生 Session 保留规则。遗忘知识不删除这些 Session 记录；本包没有第二份持久审计存储，也不会静默修复未知或损坏的 Session。

<a id="dev-note"></a>
### 开发备注

无。
