---
description: "在 Atlas 组合中挂载领域远程调用客户端。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-remotes

[English](README.md) | 中文

## 概述

Atlas 页面通过已鉴权的 DSH 连接读取和更新 Atlas 领域状态。本插件为 Atlas 页面提供带类型的远程调用客户端，并在客户端实例卸载时释放注册。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

[Atlas 组合](../../bundle/atlas-app/README.zh.md)将本包与领域 Host、Client 插件一同挂载。本包没有配置字段。各页面持有自己的用户操作，只读取其注入的远程服务。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节</summary>

[Client 入口](src/client/index.ts)通过 DSH Gateway Client 挂载生成的远程调用描述。每项注册归本插件的 Cordis fiber 持有。RPC 校验、访问控制和操作由领域 Host 服务负责。

</details>

<a id="model-experience"></a>
## 模型体验

### 远程调用注册

#### 模型看到的内容

Client 通过 `ctx.remote` 获得 Atlas 方法。模型可见行为由各领域插件负责。

#### Token 影响

加载远程调用客户端消耗零个模型 Token。

#### KV Cache 影响

加载远程调用客户端时，模型请求前缀保持原样。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 每项调用都需要其入口所属的 Atlas Host 服务。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
