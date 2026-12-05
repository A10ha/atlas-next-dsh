---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-03-atlas-memory-decisions

[English](2026-11-03-atlas-memory-decisions.md) | 中文

## 概述

新增独立的 Atlas 内部学习与方法任务消息来源、必读的 Jev 请求及结果审计，以及必读的当前会话文件审核配置及观察审计。决策和观察只记录事实，不表示知识准入、资源许可或操作执行成功。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-03-atlas-memory-decisions
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-02-atlas-message-sources"
    after: "c54de2e345e4ab4d8e786c1289b28eeadffa319ae3d7f5301fc80ea6360e4676"
    decision: same-version
  - root: "event:atlas-approval/configured"
    previous: null
    after: "e4a0886fa9de1d46f0eed6a14f37ced76fbae2157b0748bdca718ef505330d12"
    decision: same-version
  - root: "event:atlas-approval/observed"
    previous: null
    after: "c7b2e8ba6768f81fae782d6f49d28498481be838a64921a08f9764e7f885fff0"
    decision: same-version
  - root: "event:atlas-decision/requested"
    previous: null
    after: "ebfb1cad94feef369609d3f60af23cd506106f52f79ae5b19dc6f8000fcc6ac2"
    decision: same-version
  - root: "event:atlas-decision/settled"
    previous: null
    after: "4a18ca4f284a0a88a612818c0a604a2b021711fc4862bc6c39b518f6c773897a"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-02-atlas-message-sources"
    after: "6d38343922003b62f0ed352c271d1aa4935f00ac2e677ad8174078c4d76238a3"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-02-atlas-message-sources"
    after: "9ee8db784228af5becbaf95b6d3f681d3668a6922e4278f94adcf43f716a200f"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-02-atlas-message-sources"
    after: "55df1b4c8ce3e74bc8480327dcf2f9d795b247a99957bae15096e5aa85f761e7"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有第四版记录保留原有判别标签及字段，仍可读取。当前读取方在普通消息信封中保留新来源类别；这些类别不构成本人证据，不能授权教学或审批。接受可扩展普通来源元数据的既有读取方保留元数据而不获得新管理权；标题请求解释器继续要求专用来源及引用规则。不认识任一新必读 atlas-decision 或 atlas-approval 判别标签的读取方会拒绝整份记录，不会忽略判断后继续执行。新审计记录不标记为可忽略。判别标签可保证安全拒绝，因此保持当前写入版本。Session 外治理数据缺省为手动；通过旧写入方降级备份不受支持，并单独记入升级指南。

<a id="verification"></a>
## 验证

atlas-learning runtime.spec.ts：六项真实原生 Agent、JSONL 与回环 HTTP 联调通过，覆盖授权水位、人工审核、明确阈值准入、非法引用、取消重启及便签版本替换。atlas-learning persistence.spec.ts：当前读取方保留内部来源及四种新增事件，逐一移除必读标签后均拒绝且不修改输入。atlas-decision decision.spec.ts：24 项原生设置、凭据、HTTP 与持久审计验证通过。TypeScript SDK 及 Python SDK 的 Jev 事件投影各一项通过，保留弃权结果及原始主回答。完整产物构建与聚合检查另记于实施证据。

<a id="dev-note"></a>
## 开发备注

无。
