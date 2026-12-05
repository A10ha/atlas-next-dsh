---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-02-atlas-message-sources

[English](2026-11-02-atlas-message-sources.md) | 中文

## 概述

向现有持久消息类型添加 atlas-channel 和 atlas-memory 两种 producer 来源备选。七条差异影响 agent/inbox/spliced、developer/message、user/message 和 session/title-llm-request。本次经审查的变更保持 Session 格式 V4。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-02-atlas-message-sources
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "4d4fd432ce50db0d89735ad573b6f41dbb65f4993bcb4196248a1d83c58230ec"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "3053517187bad850a3e63e9941d7dc54cd57c7f0f8bdcf239d4b56ee29ed08cc"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "565dd359462550ed67bcb6c1cd9e5eadeb35144eed3af591ca661f806098de05"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "d7cfb5ca7c370f55d8d6fe49d81b254078a9b5a7096d23ab359afd41691ae3aa"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

现有消息来源备选不变。历史记录不需要任何 Atlas 来源，原有含义及可读性得到保留。Header 字段、事件判别值、消息角色、内容块、surface 操作、序号坐标及物理 JSONL framing 均不改变。前驱记录及已接受的 V4 checkpoint 保持完整。

已发布 V4 的来源接纳规则接受非空 producer-owned kind，排除退役的 plugin 包装；它不查询已安装的 MessageSourceMap。原生解码、当前 Session 接纳及重新编码无需安装 producer 即可保留未知来源 JSON。因此，较早的 V4 读取器可保留 atlas-channel 和 atlas-memory 元数据，并派生其中已经记录的普通 user/developer 正文。排队的 user 消息仍是普通待处理消息。渠道 sender/node/delivery 标识不授予权限：鉴权由入站流程负责，执行权限来自 Agent 配置，不来自重放的来源标签。

记忆修订及条目标识属于 producer 元数据。过期召回正文的替换已经由既有原生 surface 操作表达；读取器不需要 Atlas 投影即可遵守这些已记录替换。来源标签不会确认候选，也不会采纳或执行方法。不含 Atlas 的读取器保留已记录正文，但不提供新的 Atlas 召回、纠正或验证操作。这些可选产品操作需要 Atlas 服务；缺少它们不会改变原生消息表示，也不授权其他解释。

标题请求的差异是其通用 UserMessage 声明的传递性扩宽，不是新增可接纳的标题 payload。既有原生关系校验仍要求唯一的 dsh-session-title-llm 消息，以及对更早人工 user 消息的引用。来源为 atlas-memory 或 atlas-channel 的标题快照仍然无效。read 和 write 打开均在暴露句柄前拒绝此输入，保留文件字节且不发布后继 generation；拒绝不会变成恢复截断。原有合法标题快照仍可读取。

对较早读取器行为的证据使用本检出的、独立于 producer 的已发布 V4 codec 和原生 JSONL provider，而不是启动外部旧应用二进制。V3 读取器保持既有的 V4 header 拒绝行为。受支持的 V4 读取器已能保留新增普通来源元数据，并继续拒绝不支持的标题表示，因此无需新格式判别值或相邻迁移。

<a id="verification"></a>
## 验证

rtk proxy node node_modules/vitest/vitest.mjs run packages/session/session-format-v3-to-v4/tests/attribution.spec.ts packages/session/session-format-v3-to-v4/tests/message-sources.spec.ts packages/session/session-persistence-jsonl/tests/native-source-admission.spec.ts --maxWorkers=1：3 个文件、44 个测试通过。现有回归覆盖无 producer 的来源、来源接纳、未知 JSON 元数据，以及普通和 zstd 文件在 read/write 访问下的存储保留。

额外隔离的合成读取检查在 inbox、user 和 developer 消息位置使用确切 Atlas 来源字段，并保留一个合法标题快照。两种 Atlas 来源与历史 user 来源均通过已发布 V4 编解码、原生 JSONL read/write 和 detached Session 消息派生。非法 Atlas 标题来源被拒绝，文件不变且没有新 generation：10 个测试通过。命令为 rtk proxy node node_modules/vitest/vitest.mjs run --config atlas/.local/atlas-persistence.vitest.ts；诊断输出保留于 atlas/.local/atlas-persistence-reader.log。检查不安装 Atlas producer，也不读取用户 Session。

最初原生 persistence-changes --check --json 恰好报告上述四个 root 的七条兼容性审查差异，没有 SessionHeader 变化。本记录使用明确的 same-version 决定及原生生成的 after schema。登记后执行 rtk proxy node --import tsx scripts/persistence-changes.ts --check --json 通过：65 个 root 匹配 20 条历史记录，没有未确认变化。源类型、SESSION_FORMAT_VERSION 和 finalized checkpoint 均不改变。

<a id="dev-note"></a>
## 开发备注

无。
