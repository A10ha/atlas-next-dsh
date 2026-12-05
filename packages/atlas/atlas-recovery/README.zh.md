---
description: "当前应用恢复点、自动本地备份及重启恢复。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-recovery

[English](README.md) | 中文

## 概述

为当前应用保存恢复点，包含会话、附件、记忆、方法、随手记、角色、受管资源和设置。可配置本地备份目录及可选的自动备份。核对备份后，在下次启动时替换当前状态。凭据和外部工作区文件保留在当前电脑。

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

在 [Atlas 应用](../../bundle/atlas-app/README.zh.md)中打开设置 → 备份与恢复。立即备份将手动副本写入已配置目录。恢复可选择已有记录或上传当前应用的 JSON 备份，不要求空数据目录。

迁往 DeepSeek Harness 时，在同一页选择「导出插件数据」，再到目标配置档的「Atlas 备份」页导入下载的文件。导出涵盖下文列出的领域。会话、应用设置和凭据值留在源应用。凭据及外部 Skill 目录需要在目标配置档重新配置。

[独立 bundle](../../../atlas/plugin/README.zh.md)提供领域备份，覆盖记忆、工作台数据及便签图片、Atlas 角色、受管 Skill 与 MCP 连接、Bot 记录和 Atlas 用量。配置档所有者可以创建、下载、校验和导入归档。导入先检查归档及目标领域，创建安全备份并保存确认过的原归档，再写入领域数据。写入失败时保留已写数据，所有者可重试同一份归档。各领域写入前会拒绝数据冲突。整应用恢复使用 Atlas 启动事务。

### 配置与范围

Atlas bundle 提供 `home`、`maxBackupBytes`、`pollIntervalMs` 和 `defaults`。完整配置由 [bundle 补丁](../../bundle/atlas-app/cordis.patch.yml)维护。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `home` | 必填 | 当前应用数据目录 |
| `maxBackupBytes` | 必填 | 完整 JSON 文档字节上限 |
| `pollIntervalMs` | 必填 | 空闲与期限检查间隔 |
| `defaults.directory` | 必填 | 初始本地保存目录 |
| `defaults.automatic` | 必填 | 初始自动备份开关 |
| `defaults.intervalHours` | 必填 | 备份间隔，1–720 小时 |
| `defaults.keepCount` | 必填 | 自动备份保留数，1–365 |

产品默认关闭自动备份；开启后的默认间隔为 24 小时，保留七份自动副本。更换目录不会移动原目录文件。成功创建新副本后，仅轮换有效自动备份，手动、恢复前和损坏文件保持保留。

### 恢复与失败

恢复校验选中文档及 SHA-256 摘要，先创建恢复前备份，再暂存替换内容，不修改运行中的数据。重启时在插件打开数据前应用暂存内容。必需插件启动失败时回退文件；切换成功后原始目录也保留在 `recovery/restores/`。重启前可取消待恢复操作以保留当前状态。暂存到重启之间的新修改会保留在原始目录中，但不会进入恢复后的状态。

恢复后 Bot 停止，原先活动的自动化任务暂停。未完成平台投递标为未知，不再次发送。原生会话各代文件逐字节复制。备份排除凭据、环境文件、已安装包、缓存、外部 Skill 和工作区文件。备份含个人内容和受管 Skill 文件，请妥善保管。此格式不导入历史 Atlas 的纯领域备份包。

自动备份等待 Agent 空闲，失败会记录在持久状态及默认日志中。读取失败、无效路径、预览变更或文档超限会拒绝操作。损坏或不可读取的文件保留供检查。

`activitySummary()` 提供缓存的自动备份偏好、操作状态和时间，不列出备份记录。操作开始、结束及偏好改变会发送 `atlas-recovery/status-changed`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

[服务](src/index.ts)先排空原生 Session writer，再占有 storage-domain 写队列并捕获应用拥有的文件。原生设置 schema 脱敏秘密字段。[启动准备](src/restore.ts)通过可续跑的日志安装暂存目录，并向 profile 启动器返回提交/回退操作。[快照解析器](src/snapshot.ts)拒绝路径越界、链接、冲突、无效 base64 与校验值不匹配。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

[客户端](../../client/ui-atlas-recovery/README.zh.md)、[原生存储](../../storage/storage-domain/README.zh.md)和 [profile 启动](../../boot/app-boot/README.zh.md)分别拥有界面、写队列与启动顺序。

-----

<a id="model-experience"></a>
## 模型体验

### 数据恢复

#### 模型可见内容

`ctx.atlasRecovery` 不提供模型工具，不修改模型请求，也不向远端服务发送数据。

#### Token 影响

备份与恢复不调用模型。恢复后的记录通过原有拥有方影响后续请求。

#### KV Cache 影响

恢复后的 Session 各代文件保留请求历史。之后的记忆和角色选择可能改变后续请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

应用恢复有明确限制。

- 当前产品布局将数据保存在同一 home 下的 `storages`、`sessions`、`attachments` 和 `managed-skills`；自定义存储 provider 与外部根目录需另行备份。
- 备份与恢复期间使用单个应用实例，不协调其他进程的写入。
- 文档是有大小限制的 JSON 文件，不提供流式、加密或云同步；手动与恢复前副本需自行管理磁盘空间。
- 浏览器本地布局偏好、已安装插件代码、凭据和外部文件正文不进入快照；缺少的外部依赖需单独配置。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
