---
description: "使用原生 Session 插件记录保存独立 Atlas 的判断审计。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-atlas-decision-audit

[English](README.md) | 中文

## 概述

独立 Atlas bundle 在原版 DSH 中使用此适配器，将冻结的 Jev 输入和结果分别保存为原生 Session 插件记录。消费方仍要求同一轮次内有唯一的一对记录，并从磁盘核对。

文件审核以独立插件记录保存会话设置与观察结论。接受审核之前，运行服务从磁盘核对确切记录。读取历史审计不影响授权。

## 目录

- [使用本包](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

安装 Atlas bundle 即可同时加载适配器和共用判断服务。Atlas 应用继续沿用现有事件表示。 [Atlas bundle](../../../atlas/plugin/README.zh.md) · [判断服务](../../atlas/atlas-decision/README.zh.md)

## Model Experience

无。审计记录不进入模型上下文。

#### KV Cache effect

存储适配器不改变请求或缓存键。

## Known Limitations and Deferred Work

- 适配器要求 DSH 支持实验性 Session 插件记录。原版读取器可以保留并跳过记录。
- 审计缺失或无效时，消费方无法使用对应判断。

<a id="dev-note"></a>
### 开发备注

测试使用的发行版见[兼容记录](../../../atlas/evidence/dsh-plugin-phase3-2026-12-04.md#后台学习与-jev-判断)。
