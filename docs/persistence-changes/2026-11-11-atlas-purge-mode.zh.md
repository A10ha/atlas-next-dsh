---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-11-atlas-purge-mode

[English](2026-11-11-atlas-purge-mode.md) | 中文

## 概述

记录用户明确选择的 Purge 模式及退出时需要恢复的精确权限。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-11-atlas-purge-mode
baseline: false
changes:
  - root: "event:atlas-purge/state"
    previous: null
    after: "3a5fa7b5784208b72989208dc8006f301948ea432797c4962dac48797da21573"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

没有 atlas-purge/state 的既有会话保持未启用。新判别标签将这类记录与已有事件载荷分开，不改写已提交代次或既有事件。权限变更和模型上下文仍通过原生操作记入日志；投影重放不会发起模型请求或工具。

<a id="verification"></a>
## 验证

Purge 和角色模板的定向 Loader 测试15项通过，覆盖权限恢复、取消、恢复失败、重放和 Session writer 关闭前释放。所属包 TypeScript 构建通过。

<a id="dev-note"></a>
## 开发备注

无。
