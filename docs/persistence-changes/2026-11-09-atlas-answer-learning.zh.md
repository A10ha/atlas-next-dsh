---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-09-atlas-answer-learning

[English](2026-11-09-atlas-answer-learning.md) | 中文

## 概述

Atlas 内部记忆任务的消息来源新增 feedback，标识独立的回答整理。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-09-atlas-answer-learning
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-09-atlas-entity-classification"
    after: "07d9c5a7db43fd2026645aca73baefe7ef9c15397fe8d81010dbc696169e5593"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-09-atlas-entity-classification"
    after: "af981d6f0e6b95ce44e252e03a082e629904dbc2929275cb6434d4cdaaee61af"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-09-atlas-entity-classification"
    after: "62c1d02259b0c6d1a385d35857d8dcee924139299e65d125cbeb8a59bc2fb728"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-09-atlas-entity-classification"
    after: "e5acaab0792f48418a0d535c2218b2a898dcce8eb5db9f99b2ce2c5857d9564f"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

旧任务保留原有含义。读取器按来源种类排除内部任务的本人输入资格。回放保留原始提示，不按任务标签派发工作，新旧记录使用同一会话格式。

<a id="verification"></a>
## 验证

回答学习回归覆盖独立模型调用、原文查看、原生标记改选与取消。原有通用反馈测试通过。

<a id="dev-note"></a>
## 开发备注

无。
