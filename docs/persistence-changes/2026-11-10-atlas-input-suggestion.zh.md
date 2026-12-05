---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-10-atlas-input-suggestion

[English](2026-11-10-atlas-input-suggestion.md) | 中文

## 概述

用于生成追问建议的提示记录在独立 Agent 会话中，消息来源 `atlas-input-suggestion` 携带原会话 ID 与已完成的轮次编号。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-10-atlas-input-suggestion
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-09-atlas-answer-learning"
    after: "469061a8265be77aed037c4eeff58de9756d123a2b17b5d9f0c53c6e17650b0f"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-09-atlas-answer-learning"
    after: "1a6ef17222f523b3f7496333e509c4afe68616d22cd56f0dc53aca3c426085f9"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-09-atlas-answer-learning"
    after: "cf625768d5fcb0ea96ce726964e3d0cab6ba568d6d87d6c0714582ae6d7839ea"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-09-atlas-answer-learning"
    after: "ca501e376ea6173d2d80972169aff6bbb30f635cbd69c359aa5027a8b946c2cd"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有消息来源保留原义。没有推荐功能的读取器在回放时保留未知来源对象和消息正文。来源说明内部提示的用途，不授予发送消息的权限。推荐服务按已有的 `user` 来源识别用户提问。

<a id="verification"></a>
## 验证

追问上下文测试验证了内部提示和未完成轮次不会参与推荐。V4 关系测试重开含未知来源的消息，确认原有来源元数据保留。

<a id="dev-note"></a>
## 开发备注

无。
