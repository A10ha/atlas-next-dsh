---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-06-atlas-role-generation

[English](2026-11-06-atlas-role-generation.md) | 中文

## 概述

新增 atlas-role-generation，记录无工具 AI 角色草稿输入的生产者。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-06-atlas-role-generation
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "e3e6a9f2ff9e9902cad84ff238fb5c0fc184b302741262f48892f936de61637c"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "03b5e455efb20d95fc606937afd8b14cf8c9dd704cedc2d38887723f377dca9c"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "0c9dd829ffd75b9d923e4445dcaaf97299a648f6910a763740574a87fbb2153d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "f749941085434e97d29ddefe66b3227dd60c59aeb9a823dea9faecc1edfbcdca"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有消息成员与 Session 头保持不变。新来源使用独立 kind 判别值，不重新解释已有 kind。当前读取方将其作为后台输入保留并回放；本人输入的消费者继续要求 source.kind=user。不认识该 kind 的读取方必须保留来源对象或拒绝读取，不能归为本人输入。已有判别值和必需字段均未变化，因此保持当前写入版本。

<a id="verification"></a>
## 验证

SDK atlas-role-generation 合成录制与无密钥回放通过：两个原生 Session 日志可往返，子 Agent 没有工具定义，明确保存后角色字段与修订符合预期。真实 Atlas WebUI 验证生成、仅应用建议和原生角色试用。六项真实组合策略测试验证角色/资源写入及实际调用。

<a id="dev-note"></a>
## 开发备注

无。
