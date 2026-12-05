---
description: "Atlas 渠道节点、认证平台适配器、身份路由和 DSH Bot 执行。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-channels

[English](README.md) | 中文

## 概述

将 QQ WebSocket、QQ 签名 Webhook、企业微信 AI Bot 和微信 OC 账号接入 Atlas。配置 Bot 路由与权限、使用微信扫码授权、查看真实投递回执，并在 Atlas 接管 Bot 会话。重启后保留 DSH 历史，重复入站和中断投递不会触发自动重发。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Atlas bundle 挂载 `ctx.atlasChannels`；在[渠道工作台](../../client/ui-atlas-channels/README.zh.md)配置节点与凭据。

独立 [Atlas bundle](../../../atlas/plugin/README.zh.md) 在原版 DSH 挂载同一服务。它使用原生 WebServer、Session、凭据服务，并通过子 Agent 树接口查询实时归属。平台目标、Bot 配置和投递记录保存在所选的 DSH home。

### 配置

挂载组合必须显式填写全部传输策略字段。

| 字段 | 含义 |
| --- | --- |
| `pathPrefix` | 专用回调和 ABP 路径前缀。 |
| `maxBodyBytes` | 回调请求体和 ABP 帧大小上限。 |
| `replayWindowMs` | 平台事件允许的时间戳偏差。 |
| `requestTimeoutMs` | 请求、握手和回执的超时。 |
| `approvalTimeoutMs` | Bot 权限审批的最长等待时间，包含审批消息投递。 |
| `retryMinMs`, `retryMaxMs` | 连接退避上下限。 |
| `heartbeatMs` | ABP Ping/Pong 间隔。 |
| `maxHistory` | 可见投递历史保留数量，去重标记继续保留。 |
| `authorizationTimeoutMs` | 单次微信扫码授权的总等待上限。 |
| `authorizationPollIntervalMs` | 二维码状态查询与等待验证码的间隔。 |
| `mediaCdnOrigin` | 微信媒体 CDN origin；请求始终限制在该 origin。 |
| `mediaMaxBytes` | 每张下载或上传图片的编码字节数上限。 |

节点配置选择 DSH 工作目录、Provider/模型、Agent 预设、权限预设、角色说明和可选的工具白名单。空列表禁止全部工具，`null` 保留预设工具集。预设配置自身 Skill/MCP 能力，局部限制无法授予 DSH 组合中不存在的能力。

Bot 执行期间，普通澄清和选择通过同一 Session 的文字回复完成。普通阻塞与定时表单立即返回 `CHANNEL_INTERACTION_UNAVAILABLE`，提示改用文字提问。权限请求和单个 approval-intent 问题会直接向 Bot 发送操作说明和新的审批编号。回复 `确认 <编号>` 仅允许本次操作，回复 `拒绝 <编号>` 拒绝；也支持 `/approve <编号>` 和 `/reject <编号>`。只有同一节点、会话、场景及目标中的原发起人可以决定。错误、过期或重复编号不授权；沉默、取消、暂停、停止和重启均不放行。不提供永久授权。当前运行实例拥有的子 Agent 原生权限请求使用同一 Bot；独立桌面 Agent 保留自己的答题器。桌面接管仍可自选。

审批回复绕过普通执行队列及其在途数量限制，经过去重并保留在 Bot 历史，不额外启动模型轮次。原操作取得决定后继续，使用最新已接受消息的上下文回复，最终结果同时结算已接受的审批回复记录。无效审批指令会收到纠正说明。原生请求保留原审批审计。待审批匹配只在当前进程内有效，历史编号在重启后不表示授权。确认只有在审批消息成功投递后才能授权。企业微信结束审批提示流，并在审批回复的消息流中交付后续结果；QQ 为多条回复分配递增序号。

`globalWorkspace: true` 允许跨目录读取当前操作系统账号可访问的内容。保存时将 `cwd` 解析为账号主目录，并选择原生 `read-only` 权限预设；该预设必须启用只读沙箱。新会话从主目录开始，不将其登记为项目工作区；其他目录使用绝对路径访问，操作系统权限仍然有效。省略或设为 false 时保留指定工作区模式；切换模式后，后续输入使用新会话。

Bot 页新建的节点保持停止。启动与停止明确控制连接；暂停回复保留连接，取消正在执行的 Bot 工作，将后续输入记录为待人工处理，不唤醒模型。恢复回复处理新输入，不自动重放暂停期间的记录。应用启动时，已启用的 Bot 按保存的运行或暂停回复状态重新连接。已停止或已禁用的 Bot 保持断开。DSH 会锁定已开始 Session 的预设，因此更改工作目录或预设会为后续输入分配新 Session，原日志仍可查看。模型、角色说明和工具白名单更改影响既有 Bot 会话的下一请求。

`putCredentials` 通过 DSH credentials 写入 `secret`、`token`、`aes_key`、`bot_token` 或 `abp_token`。配置、目录、备份和诊断状态不含凭据值。微信消息上下文 token 仅在准入操作期间存在，不写入持久渠道记录。

已保存的微信 Bot 通过 `startAuthorization` 获取真实二维码并开始有截止时间的状态操作；`submitAuthorizationCode` 提交平台要求的验证码，`cancelAuthorization` 停止并排空操作。授权不会自动启动消息接收。取消、更换授权、修改配置、删除和卸载会阻止旧平台响应提交凭据。凭据写入已经开始时，取消会等待该写入结算：成功写入保持已确认，取消返回 `authorization-confirmed`，不会声称已取消。二维码内容和验证码只保留在临时操作中，不进入 Bot 备份。状态查询重定向仅接受配置 origin 或 HTTPS 微信域名；确认响应中的后续 API origin 与配置不同则明确拒绝。

`followCatalog` 通过既有 Remote 连接传递初始目录和后续状态变化，包含凭据存在标记、临时授权状态和连接证据；中止或返回迭代器会释放监听。Webhook 监听在收到有效签名或解密的平台请求前保持 `waiting-callback`。微信只在成功收到经过鉴权的 updates 响应后进入 ready。企业微信仅检查凭据的测试返回 `callback-credentials-present`，不代表公网回调已可达。

微信图片在消息准入前下载、解密并通过原生附件服务校验。图片输入要求模型声明支持图片。回复可包含原生 assistant 图片块，以及当前轮通过 `present` 明确交付的图片文件；文件读取遵守 Agent 局部文件系统权限。交付图片按实际字节识别，支持没有扩展名的原生附件文件；不支持的文件在任何回复发送前明确失败。投递分别记录文本与每张图片的结果，后续项失败时仍保留已经成功的回执。`imagePreview` 只读取所选投递拥有的附件引用；回复索引对应完整 `replyParts` 数组。

`activitySummary()` 分别统计已配置节点、应连接节点、已连接且允许回复的 Bot，以及暂停和失败数量，不读取投递记录。`atlas-channels/status-changed` 随已有目录通知发送；暂停回复不表示传输连接断开。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 平台与 ABP 行为

QQ 直连节点获取 access token 后连接平台网关、鉴权、交换心跳并按有界退避重连。QQ Webhook 节点验证原始时间戳和请求体的 Ed25519 签名，回答平台握手并拒绝过期事件。企业微信节点验证 SHA1 签名，为配置的接收方解密 AES-CBC 消息，返回初始加密流，并在平台刷新流时提供最终回复。微信节点认证轮询更新，仅在入站持久准入后推进游标。

ABP 专用入口位于既有 DSH WebServer 的 `<pathPrefix>/abp/<node-id>`。升级连接需要配置的 Bearer 凭据。信封使用 `version: abp/1.0`、`hello`/`hello_ack`、`heartbeat`/`ack` 和规范的 `event.message` Session、发送者及消息字段。DSH 通过 `result.final`、`reply_parts` 和对应消息的 trace ID 回复；每条审批提示需要独立投递回执，最终结果使用确认消息的 trace。适配器必须以 `accepted: true` 和非空 `receipt` 确认真实平台投递；仅收发 WebSocket 帧不会产生成功回执。重连后仍执行 Ping/Pong、握手超时、时间戳、精确节点/平台身份和并发准入限制。

ABP 升级与平台签名回调使用对应的协议凭据。Bot 管理 RPC 使用 DSH 会话鉴权。

路由按优先级匹配来源节点、会话、发送者及可选正则。既有会话保留可用目标；目标不可用时尝试后续规则，再回退来源 Bot。每个去重键均包含平台账号/节点身份。去重标记独立于有界可见历史保留，并能跨重启生效。

Bot 域另行保留曾经绑定的原生 Session id，不依赖当前绑定与有界投递历史。`catalog.sessionIds` 为专属 UI 区域提供这组身份。更改工作区或预设、清理投递历史和重启都保留旧成员，不复制或移动 Session 日志。缺少保留集合的旧数据从尚存绑定和投递推导 id；已从两者消失的 id 需要额外证据才能恢复。显式恢复备份时，该集合由恢复的数据替换。

桌面接管会取消并排空渠道任务。后续渠道输入保留在同一 DSH Inbox，不唤醒模型或向平台回复。交还 Bot 后，后续消息可驱动原生 DSH 循环。删除节点会停止任务并移除路由和身份映射；DSH 会话与历史投递记录独立保留。

### 持久化与失败

Bot 在首个步骤开始前失败时，输入会保留到主机重启后，等下一次唤醒时处理。平台重投同一消息 ID 时会去重。恢复轮次的结果留在原会话中，其回复、文件和审批请求不会发给下一条消息的发送者。

`atlas_channels` DSH 存储域负责原子更新渠道状态。投递依次经过 received、running 和 delivering。真实 HTTP 响应、完成的加密回调响应或明确适配器回执才能提交 delivered。发送前取消提交 cancelled。重启保留去重记录，并将未完成的 Bot 执行和结果不确定的外发标记为 unknown。结果未知的记录不会自动重放。

ABP 入站确认在渠道记录持久化后发送。进程异常退出时，如果会话仍由桌面接管，重新打开同一 Session 会恢复尚未进入原生队列的已接收消息。Atlas 核对原始入队记录，已处理或已删除的输入不会再次入队。原生队列落盘后才标记交接完成。恢复保留原投递身份，且不唤醒模型。若无法确认队列已持久化，先查看会话收件箱，再决定是否请发送者重新发送。

微信发送遵循平台可选结果字段：HTTP 成功且响应为没有明确错误的有效 JSON 对象即记录送达，包括 `{}` 或仅包含 `message_id` 的响应。畸形 JSON、网络失联和超时保留发送结果未知；明确的凭据失效响应会停止轮询并要求重新授权。CDN 上传成功要求 HTTP 200 和最终 `x-encrypted-param` 响应头。媒体重定向与其他 CDN origin 会被拒绝。中断后的回复项保留已完成回执，发送中的项标记未知，尚未发送的项取消。

`exportBackup`、`validateBackup(document, forRestore?)` 和 `restoreBackup` 是不经 Remote 或工具暴露的内部组合接口。Atlas 应用导出的可移植归档使用目标配置档的 Bot 预设 ID。恢复只接受空域或同一归一化备份；全部节点停止，重置旧版 `autostart` 字段，清除临时游标，并将未完成投递标记 unknown。`forRestore: true` 执行同样的空域/幂等预检。用户需单独重新配置凭据。Bot 备份保存原生图片引用，不包含图片字节；应将原生附件数据目录与 Session 数据一并保存。平台下载参数和图片密钥不进入备份。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [DSH 架构](../../../docs/architecture.zh.md)：执行与 Session 的所有者。
- [渠道工作台](../../client/ui-atlas-channels/README.zh.md)：配置和接管界面。
- [凭据](../../credentials/credentials/README.zh.md)：秘密存储与查询。

-----

<a id="model-experience"></a>
## 模型体验

### 已认证渠道输入

#### 模型看到的内容

平台文本与准入后的原生图片引用作为 `atlas-channel` 用户消息进入 DSH Inbox，记录节点、投递、发送者和会话。角色说明与全局只读工作区指引使用局部提示段落。渠道执行追加已记录的指令，要求在最终文字回复中提出普通问题，并等待 Bot 内的明确权限决定，执行结算后释放。普通表单返回改用文字提问的指引；权限调用方取得原生决定或原审批选项标签。审批指令不进入模型 Inbox，产生的工具结果与原生审批审计保留决定，不虚构答案或批准。

#### Token 影响

每条准入消息为会话增加其文本与受支持图片；图片 Token 计费取决于所选 Provider。配置的角色说明和固定渠道交互指令为当前系统提示贡献文本。重复投递、连接管理与回执不会触发模型请求。

#### KV Cache 影响

会话历史通过标准 DSH Session 日志增长。角色或模型更改可能改变下一请求前缀；平台重连和重复入站不改变已记录模型上下文。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 尚未使用真实平台账号或模型凭据；隔离协议服务与受控模型验证了四条交付协议链路。QQ 平台权限、企业微信回调可达性及微信账号资格仍需账号级验收。
- 所有适配器支持文本，微信支持原生图片接收与回复。音频、视频和任意文件不在本次交付内。已有微信 Bot token 仍可作为扫码授权的备选配置方式。
- 未知投递结果需人工调查，绝不自动重发。平台返回 `binded_redirect` 且没有新凭据时明确报告已有绑定，不推断当前 Bot 已拥有该账号。
- ABP 适配器必须实现上述显式回执扩展；旧节点仅返回未经验证的最终载荷时不能声称已投递平台。

<a id="dev-note"></a>
### 开发备注

无。
