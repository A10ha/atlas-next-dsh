---
kind: upgrade-guide
description: "Atlas Bot 管理将暂停回复与断开连接区分，并要求显式配置授权和媒体限制。"
---

# Atlas Bot 连接与回复控制

[English](guide.md) | 中文

## 变更

Atlas 的“渠道”入口改为 Bot。已有 Bot 身份、凭据、原生 Session 和 `atlas_channels` 存储名称保持有效。平台配置、实时连接状态、会话与诊断统一在 Bot 页面管理。

暂停回复保留 IM 连接，取消当前 Agent 工作，并记录新输入供人工处理。恢复后处理后续输入。停止连接会断开平台并排空在途工作。发送结果未知的消息无法撤回，也不会自动重发。

“启动应用时连接”开关已移除。应用启动时，已启用的 Bot 按上次的运行或暂停回复状态重连。已停止或已禁用的 Bot 保持断开。既有 `autostart` 值仍可读取。

Bot 执行不弹出桌面窗口。普通问题通过文字回复完成；权限由原发起人针对显示的审批编号回复 `确认 <编号>` 或 `拒绝 <编号>`。决定仅覆盖本次操作，过期、重复和身份不符的编号不授权。取消、暂停、停止、超时和重启撤销待审批；桌面接管可自选。

`atlas-channels` 插件要求 `authorizationTimeoutMs`、`authorizationPollIntervalMs`、`approvalTimeoutMs`、`mediaCdnOrigin` 和 `mediaMaxBytes`。正式 Atlas bundle 已提供；自定义行需要补充这些字段，因为配置档覆盖会替换整份配置。扫码登录使用原生凭据服务，授权结果、二维码内容和验证码不进入备份。仅配齐回调凭据时显示等待平台验证。

微信图片使用原生持久附件。Bot 历史保存附件引用与逐项回复回执，Atlas 领域备份不包含所引用的图片字节及原生 Session；这些内容需通过原生 Session 与附件备份保存。部分发送成功时保留成功回执，其余部分明确标记失败或结果未知。

调用 `ISession.loadThrough(seq)` 的自定义浏览器插件需处理历史读取失败时的 Promise 拒绝。较早成功取得的页面仍然可用，调用者可重试；历史窗口替换所取消的过期读取保持静默。

## 迁移

1. 打开 Bot，选择已有连接；无需重建配置或复制凭据。
2. 若 `cordis.patch.yml` 覆盖 `atlas-channels`，保留已有字段并增加 `authorizationTimeoutMs: 180000`、`authorizationPollIntervalMs: 1000`、`approvalTimeoutMs: 300000`、`mediaCdnOrigin: https://novac2c.cdn.weixin.qq.com` 和 `mediaMaxBytes: 8388608`，再明确调整。媒体地址必须匹配所配置的 origin，不接受重定向。
3. 使用“暂停回复”保留输入供人工处理。若希望下次启动时保持断开，请在退出应用前点击“停止连接”。对外操作前先检查待处理和结果未知的记录。
4. 微信 Bot 先保存工作区、模型和预设，再发起扫码授权。手机确认后核对授权状态，并显式启动已保存的 Bot。配置检查成功不代表消息已投递，请在 Bot 会话中检查真实平台结果。
5. 在 IM 中回复 Bot 问题。权限审批时，复制显示的含编号确认或拒绝指令；确认继续原操作，拒绝不会执行。ABP 适配器必须确认每条提示，最终结果使用确认消息的 trace。
