---
description: "在原版 DSH 正常退出后，将待处理 Bot 输入保留给同一会话。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-atlas-takeover-inbox

[English](README.md) | 中文

## 概述

独立 Atlas bundle 在正常退出时保留人工接管会话的待处理 Bot 输入。DSH 为同一会话恢复 Agent 时，这些消息会回到原生收件箱。

## 目录

- [使用方式](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延后事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用方式

安装独立 Atlas bundle，使用 Bot 的人工接管操作。重启 DSH 后从原会话发送一条消息，即可处理之前待处理的输入。 [Atlas bundle](../../../atlas/plugin/README.zh.md)

<a id="model-experience"></a>
## 模型体验

通过原生收件箱间接影响模型。所有者在同一会话开启一轮时，原生收件箱会投递恢复的消息。

#### KV 缓存影响

恢复的消息作为普通收件箱输入追加到请求。适配器不添加提示词，恢复期间也不发起模型请求。

## 已知限制与延后事项

<a id="known-limitations-and-deferred-work"></a>

适配器使用实验性会话插件记录。原版 DSH 在卸载 Atlas 后仍可读取会话。

- 恢复待处理输入需要正常退出，且同一 Bot 绑定仍处于人工接管状态。

<a id="dev-note"></a>
### 开发备注

检查点保存等待下一轮的原生消息身份，投影按原顺序保留消息。恢复原生收件箱后消耗检查点，继承的检查点不会将输入恢复到其他会话。 [验收脚本](../../../atlas/plugin/verify-channels.mjs)
