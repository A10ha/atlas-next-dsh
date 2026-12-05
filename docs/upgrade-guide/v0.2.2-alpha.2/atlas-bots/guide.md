---
kind: upgrade-guide
description: "Atlas Bot management separates reply pause from disconnection and requires explicit authorization and media limits."
---

# Atlas Bot connections and reply control

English | [中文](guide.zh.md)

## Change

The Atlas Channels entry becomes Bot. Existing Bot identities, credentials, native Sessions and the `atlas_channels` storage name remain valid. Platform setup, live connection state, conversations and diagnostics share the Bot page.

Pausing replies keeps the IM connection, cancels active Agent work and records new input for manual handling. Resume processes future input. Stop disconnects and drains work. Sends with unknown outcomes cannot be retracted or resent automatically.

The Connect on launch switch is removed. Enabled Bots reconnect in their last running or paused mode. Stopped and disabled Bots stay disconnected. Existing `autostart` values remain readable.

Bot work opens no desktop prompts. Ordinary questions use text replies. For permissions, the original sender replies `确认 <id>` or `拒绝 <id>` with the displayed approval ID. Decisions cover one action; expired, repeated or mismatched IDs grant nothing. Cancellation, pause, stop, timeout and restart withdraw pending approvals. Desktop takeover is optional.

The `atlas-channels` plugin requires `authorizationTimeoutMs`, `authorizationPollIntervalMs`, `approvalTimeoutMs`, `mediaCdnOrigin` and `mediaMaxBytes`. The shipped Atlas bundle supplies them. Custom rows must include these keys because profile overlays replace the full config. QR login uses native credentials; authorization results, QR content and verification codes are excluded from backups. Callback credentials alone are displayed as waiting for platform validation.

WeChat images use native durable attachments. Bot history stores attachment references and individual reply receipts; Atlas domain backups do not include the referenced image bytes or native Sessions. Preserve those with native Session and attachment backups. A partially sent reply keeps successful receipts and reports failure or an unknown outcome for the remaining parts.

Custom browser plugins using `ISession.loadThrough(seq)` must handle a rejected completion when history reads fail. Successful earlier pages remain available, and callers can retry; obsolete reads cancelled by a history-window replacement remain silent.

## Migration

1. Open Bot and select an existing connection. Existing configuration does not require recreation or credential copying.
2. If your `cordis.patch.yml` overrides `atlas-channels`, retain its fields and add `authorizationTimeoutMs: 180000`, `authorizationPollIntervalMs: 1000`, `approvalTimeoutMs: 300000`, `mediaCdnOrigin: https://novac2c.cdn.weixin.qq.com` and `mediaMaxBytes: 8388608`. Adjust these values deliberately. Media URLs must match the configured origin; redirects are rejected.
3. Use Pause replies to retain input for manual handling. To stay disconnected on next launch, use Stop connection before closing the app. Review pending and unknown records before acting externally.
4. For WeChat, save the Bot's workspace, model and preset, then start QR authorization. Confirm in WeChat, verify that authorization completes, and start the saved Bot explicitly. A successful configuration check does not prove that a message was delivered; inspect the platform result in the Bot's conversations.
5. Reply to Bot questions in IM. For permissions, copy the displayed confirmation or rejection command with its ID. Confirming continues the pending action; rejecting prevents it. ABP adapters must acknowledge each prompt and use the confirmation trace for the final result.
