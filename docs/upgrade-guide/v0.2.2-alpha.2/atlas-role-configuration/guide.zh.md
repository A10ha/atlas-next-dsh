---
kind: upgrade-guide
description: "Atlas 模式声明与扩展设置由受管角色和统一资源配置中心替代。"
---

# Atlas 角色与资源配置

[English](guide.md) | 中文

## 变更

Atlas 组合将四个静态预设声明替换为受管角色。`standard`、`ptc`、`minimal` 和 `cordis` 保留原生执行模板；开发工程师与资料研究员用于日常工作。设置打开统一配置中心，提供角色编辑、AI 建议、Skill 和 MCP 服务。原生会话、Bot 连接、定时任务与委派 Agent 使用同一个预设注册表。需要移除旧 Atlas 预设行的自定义覆盖。

`ManagedSkill` 新增必需的 `effective` 字段，表示启停限制前胜出的来源，需要同步目录消费方及测试数据。导入客户端可以先预览技能包，再向 `importSkill` 传入指纹；仅传路径的调用继续可用。

## 迁移

1. 移除对 Atlas 的 `preset-standard`、`preset-ptc`、`preset-minimal` 和 `preset-cordis` 的自定义覆盖。Atlas 组合挂载 `atlas-agents` 与 `ui-atlas-agents`，并提供受管 Skill 目录。
2. 打开侧栏「Agent 与工具」。选择或创建角色，选择资源并保存。为后续会话设置所需默认角色；在 Bot 或自动化配置中重新选择已删除的角色。
3. 打开试用会话并检查可用工具。配置修改对新 Agent 生效。禁用或删除受管 MCP 服务也会撤销其运行中的资源。
4. 开发 Session 可以丢弃。不要求迁移历史角色或资源；不要删除模型供应商凭据、项目文件和外部 Skill 原始目录。

直接传入 `PluginManagerPageProps` 的客户端集成需要提供 Factory 渲染与局部插槽属性，或改为渲染 `plugins.manager`。`pluginNavigation.registerDestination(panel, open)` 将插件链接定位到承载它的主面板，导航注册随调用方释放。

MCP 接入表单替代参数与请求头的 JSON 编辑。`McpStatus` 新增必填 `check: McpCheck | null`，直接构造该类型的调用方需要补齐。`testServer` 对凭据、连接和超时失败返回检查元信息；取消与并发过期检查仍拒绝且不替换最近结果。连接配置沿用当前领域格式，检查结果仅是运行时观测。
