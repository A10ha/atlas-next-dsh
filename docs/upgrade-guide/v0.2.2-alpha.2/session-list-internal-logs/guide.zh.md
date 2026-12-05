---
kind: upgrade-guide
description: "会话列表排除既无工作目录也未绑定存活 Agent 的内部日志。"
---

# 会话列表中的内部日志

[English](guide.md) | 中文

## 变更

`session.list` 与 `api-session/added` 不展示既无工作目录也未绑定存活 Agent 的已挂载 Session。连接测试保留审计日志，同时避免创建临时会话文件夹。具有工作目录或存活 Agent 的会话仍正常列出。审计记录可通过 SessionQuery 和持久层读取。

## 迁移

1. 枚举内部审计日志的集成应使用 [SessionQuery](../../../../packages/session-query/session-query/README.zh.md)，而非交互会话列表。普通 WebUI 用户无需修改配置。
2. 验证连接测试不会改变侧栏，普通对话仍可正常访问。
