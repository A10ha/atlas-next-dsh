---
description: "保存个人素材并读取已有工作台备份，不创建新的 ToolFlow 运行。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-workbench

[English](README.md) | 中文

## 概述

保存便签的颜色、置顶和文件引用。已有 ToolFlow 定义和运行记录继续在目录与备份中可读；本服务不再提供 ToolFlow 工具、编辑、审核或执行。当前任务通过 DSH 原生会话与轨迹查看。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用此包

Atlas bundle 将本服务与 storage-domain 组合。从记忆库 → 素材编辑便签。写入需提供观察版本；过期修改失败且不覆盖新记录。已有便签 ID、颜色、置顶及文件引用保持不变。全局随手记复用这些记录与版本校验，不建立独立便签存储。

“存为素材”通过原生 session-query 读取确切的助手消息。Host 构造来源快照并核验原生图片附件后，提交一份素材。正文、任务清单、表格、代码和图片引用保存为 Markdown。编辑和冲突副本保留原始来源及素材所属图片引用。图片预览必须提供素材或草稿 ID 及其持有的附件 ID，拒绝任意附件读取。`uploadImage()` 通过原生附件服务核验浏览器上传字节，暂存归属但不创建便签或启动学习。版本保存成功时只采纳正文引用的暂存图片；新建冲突副本也可采纳来源草稿所引用的上传，同时保留来源草稿归属。取消停止认领上传，并等待原生写入结束。

`sourceAnswerSeq()` 按已保存的会话 ID 和助手消息 ID 返回原始事件序号，供客户端导航。调用需要来源会话的读取权限。会话或回答无法读取时，素材与来源快照仍可读取。

`captureEnabled` 实时偏好默认为 `true`，由客户端在通用设置中展示，关闭后保留已保存素材。`captureSaveDelayMs` 是投影给客户端的实时输入防抖间隔，默认 600 ms，范围 100–10000 ms；支持部署配置覆盖，不展示普通用户表单。

导出、校验和恢复沿用现有版本化备份格式，包含历史定义和运行记录。恢复拒绝冲突，同一备份可重复导入。历史未完成运行标为中断，启动不重放副作用。已清退的工具、方法和 provider 没有替代入口，见[升级指南](../../../docs/upgrade-guide/v0.2.2-alpha.2/atlas-ui/guide.zh.md)。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`atlas_workbench` 权威领域保留原存储名、版本和表。[index.ts](src/index.ts)拥有带版本便签写入、串行变更及备份兼容；[graph.ts](src/graph.ts)只校验历史定义，不编译或执行。[客户端插件](../../client/ui-atlas-workbench/README.zh.md)向记忆库贡献素材视图。

便签写入或删除成功后，在存储提交之后发布 `atlas-workbench/note-changed`。恢复发布空身份，使正在运行的素材任务失效，不导入历史便签。观察者失败不会将已经提交的便签误报为保存失败。可选的[学习服务](../atlas-learning/README.zh.md)在提炼或提交提案前重新核对权限及便签版本。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### 素材与保留记录

#### 模型能看到什么

`saveNote()` 及素材与备份控件不注册模型工具或提示内容，已确认记忆的召回由记忆服务负责。

#### Token 影响

本服务不发起模型请求。单独授权后，学习服务可以从新保存的素材提炼知识；备份恢复不会授权提炼。

#### KV Cache 影响

这些操作不改变 Session 的提示前缀，后续召回内容由记忆选择负责。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 历史 ToolFlow 定义只读，不能编辑或执行。文件引用保存路径，不将外部文件字节纳入本领域备份。素材业务备份包含图片引用及来源快照；图片字节保存在原生附件存储中，需要完整应用备份。删除来源会话不会移除已保存的来源快照及图片字节。

<a id="dev-note"></a>
### 开发备注

无。
