---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-09-atlas-entity-classification

[English](2026-11-09-atlas-entity-classification.md) | 中文

## 概述

Atlas 内部记忆任务消息新增 classify 值，记录分类请求及第一条支撑知识的标识。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-09-atlas-entity-classification
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-06-atlas-role-generation"
    after: "a80ab2a26f53dea514d0d1515185dd100fb46ee1357a187954556df81978b044"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-06-atlas-role-generation"
    after: "5562c0bfea5a58ec9277c62d94a1c23f1a482fa8d7ffcc07a01c7850396804ab"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-06-atlas-role-generation"
    after: "d717e9e08c3258d4c70f90ee8684707f8ed5de4f7080c6278f5db9899add6bd0"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-06-atlas-role-generation"
    after: "5da51dda8732d7b2c4695f2d3940abc27f97d899063effaa2eb902ddf01b256c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有 prepare 和 validate 记录保留其任务值和知识标识。旧读取器按 atlas-memory-task 的消息来源种类排除本人教学依据，原生会话回放保留模型收到的正文，不通过该任务值重新执行操作。新旧记录均使用现行会话格式。

<a id="verification"></a>
## 验证

来源资格、学习持久化和实体补分类的定向测试通过。正式 Web 组合将合成引文送到已配置的 Flash 模型，保留所选依据，并将证据不足的实体留在未分类。

<a id="dev-note"></a>
## 开发备注

无。
