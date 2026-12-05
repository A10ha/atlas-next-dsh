---
description: "配置本地恢复点、核对备份，并在重启后恢复当前应用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-recovery

[English](README.md) | 中文

## 概述

在设置 → 备份与恢复中管理当前应用。设置本地目录，按需开启自动备份并选择保留数量。核对已有或上传的备份后，确认在下次应用启动时替换状态。恢复前会先备份当前状态。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

[Atlas bundle](../../bundle/atlas-app/README.zh.md)将此设置页与 [Host 服务](../../atlas/atlas-recovery/README.zh.md)一并装配。此页面没有插件配置字段；数据目录、大小上限和持久备份策略由 Host 拥有。

「导出插件数据」会下载可移植归档，供已安装 Atlas 插件集的 DSH 配置档导入。归档范围与迁移步骤见 [Host 服务](../../atlas/atlas-recovery/README.zh.md#use-this-package)。

[独立 bundle](../../../atlas/plugin/README.zh.md)将此设置页显示为 Atlas 备份，提供创建、下载、校验和导入。预览显示 Atlas 数据和附件大小、文件总数及校验值。导入需要确认。导入中断后，重新打开设置可查看已保存的归档并继续。

### 设置与备份记录

立即备份将手动副本写入已保存目录。目录及自动策略修改需点击保存设置；刷新和保存失败保留草稿。外部设置修订提供明确的重新载入操作。列表标注手动、自动和恢复前副本，提供下载与恢复预览；较长列表每页显示五条。 自动备份使用开关，开启后展开频率与保留数，修改需保存才生效。目录和保留规则在对应字段旁按需查看，恢复后果在确认前持续显示。读取失败且已有记录时沿用记录区刷新；没有读回数据时在错误旁提供重试。

### 恢复确认

选择列表记录或从文件恢复。弹窗展示备份时间、应用版本、会话、文件类别、数据大小和可展开的校验值。独立的信任与替换确认框启用下次启动时恢复。更换文件会清除此前确认。未确认成功的恢复保留预览，再次执行需重新勾选。

暂存完成后，设置页持续显示重启提示及明确的取消操作。重启才应用替换，提示不宣称运行中的数据已经改变。临时操作结果使用全局 Toast，关闭设置后仍可显示。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

[浏览器入口](src/client/index.ts)注入生成的 Remote 操作与插件拥有的[查询模型](src/client/model.ts)。[页面](src/client/Page.tsx)拥有表单草稿和文件选择。共用 Input、Select、Switch、Checkbox、Tooltip、Modal、空态插图和 Toast 提供一致交互。组件不读取 Cordis 服务，也不实现独立传输。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

[Host 服务](../../atlas/atlas-recovery/README.zh.md)拥有格式校验、文件范围、失败保证与重启恢复。[Web 客户端参考](../../../docs/subsystems/web-client.zh.md)拥有渲染和注入。

-----

<a id="model-experience"></a>
## 模型体验

### 数据恢复

#### 模型可见内容

`settings.section` 中的备份设置、预览与确认文字不是模型输入。

#### Token 影响

界面操作不调用模型。

#### KV Cache 影响

界面不增加请求前缀。恢复后的记录和会话通过原生拥有方影响后续请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

此页面遵守 Host 上限。

- 目录输入是 Host 电脑上的绝对路径，浏览器位于其他电脑时也遵循此规则。
- 文件上传在读取前检查上限；不提供云端浏览、外部工作区备份或历史 Atlas 导入。
- 自动备份状态在打开或刷新页面时读取，后台操作结果由 Host 保留。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
