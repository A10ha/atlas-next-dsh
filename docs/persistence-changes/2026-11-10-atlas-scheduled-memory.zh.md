---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-10-atlas-scheduled-memory

[English](2026-11-10-atlas-scheduled-memory.md) | 中文

## 概述

无工具的班次召回核对输入使用 atlas-memory-task 来源，标记 task=schedule-recall 及发起会话编号。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-10-atlas-scheduled-memory
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-10-atlas-input-suggestion"
    after: "a5d7fcd8e5cae9016cbd823c7e5e9c8fdb68b249791d4dc43c8be2e2db873f58"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-10-atlas-input-suggestion"
    after: "0e5102ceb95ba1155b82fe2ba285a5d6cbbf38e18d9b695946844f38abd65447"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-10-atlas-input-suggestion"
    after: "13fe93378f55bebab58f810dda6d13f838c31b4f1f2e2828ba478e0aa4b98ff0"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-10-atlas-input-suggestion"
    after: "58d85d1701cb9edbbbcf4aad926efc0571c5bf0964d89a57b27094f5f3948442"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有任务的判别值与字段保持不变，当前读取方继续接受旧记录。不认识新任务的旧读取方可保留原来源或拒绝读取，不能把后台任务归为本人输入或作为指令重新执行。Session 头、知识备份和数据库格式不变。

<a id="verification"></a>
## 验证

两个独立样本集通过原生会话复验 88 笔反馈事务与 120 个追问，覆盖无工具的班次核对输入和实际收到核对后依据的新对话请求。

<a id="dev-note"></a>
## 开发备注

无。
