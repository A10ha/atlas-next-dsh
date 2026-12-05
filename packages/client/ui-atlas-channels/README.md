---
description: "Connect IM Bots to Atlas, manage native conversations and inspect platform deliveries."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-channels

English | [中文](README.zh.md)

## Summary

Connect Weixin, QQ or WeCom Bots to Atlas. Choose a project or global workspace, model and execution preset, inspect retained platform deliveries, cancel work or take over the same native conversation.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The Workspace selector includes Global workspace (read-only), which needs no project selection. It uses the home directory as its starting location and reads other accessible directories by absolute path. The permission selector stays read-only in this mode; [the Bot service](../../atlas/atlas-channels/README.md) owns its access rules and new-conversation behavior.

The Atlas composition mounts this Client plugin beside [the Bot service](../../atlas/atlas-channels/README.md). Open Bot in the sidebar, add a platform, select native workspace/model/preset and permission choices, then save. New Bots remain stopped. Enabled controls whether the Bot can connect. Editing preserves the saved workspace, model and preset selections. Built-in preset and permission names use the native locale dictionaries, while custom names remain unchanged. Configuration connects the account: Weixin offers QR authorization, confirmation, verification-code entry, expiry refresh and cancellation; existing tokens remain available under the manual option. QQ and WeCom use platform-specific credential fields. Configuration also exposes advanced connection fields, tool restrictions and routing rules. Missing models open the existing Models and providers settings while retaining the non-sensitive Bot draft.

In **Bot**, select a Bot and open **Conversations**. Click a conversation name to open it, or use its menu for takeover, return to Bot and history cleanup. **Overview** also links to recent conversations. Global chat search offers the Bot conversations filter, and dsh-context lists these conversations under **Bot 会话**. Native conversations show incoming text and images as user messages with a short Bot source label. The group preserves workspace ownership and conversation logs.

On stock DSH `0.2.2-rc.5`, the standalone bundle opens native Sessions from the Bot list or chat history search. The search scope includes Bot conversations and labels results from them. The sidebar omits known Bot conversations from its ordinary workspace and flat lists, while the original workspace membership is preserved. Bot text and images display directly in Chat, with a source label on ordinary message rows. Session events retain the Bot source.

The page header owns refresh and switches the same control to Retry after a failed catalog read. With an empty catalog, choose a platform to configure the first Bot. The page header adds subsequent accounts. Desktop opens a single Bot directly and shows the account list when there are several. Compact screens open the list first. Details show connection actions from the live status, recent activity and execution settings. A stopped connection offers Start. A connected Bot with replies paused offers Resume replies. Expand Connection record to inspect the four connection and delivery steps.

Overview separates saved configuration, authenticated connection, received messages and accepted deliveries. Its status bar counts every retained record for the selected Bot, including cancelled and manually handled records; it is not a complete-history statistic or an availability percentage. Each segment or legend opens matching records. Conversations shows compact rows with text/image indicators, time, result and native-session navigation, alongside manual takeover/return and task cancellation. Message bodies stay in the native conversation; raw errors and platform receipts expand under Details, while failure and unknown-outcome guidance remains visible. Native chat input does not automatically send to IM. When a model does not finish its reply, the delivery points to the native conversation for the specific error and asks the user to check the model configuration. Diagnostics keeps the most recent explicit connection-check result and time separately from live connection evidence; the information control beside Connection explains the check scope. Callback configuration completeness does not mean the platform verified the endpoint. Delete and history cleanup require confirmation.

Conversation bindings and retained deliveries each show paging controls above 20 rows, with a choice of 20 or 50 per page. Delivery status filters apply before paging. The first page stays live. Older pages keep their reading snapshot when records arrive or retention changes; the update hint offers an explicit refresh. Counts describe the retained list, not complete chat history. Search chat history opens the shared message search scoped to sessions proved by the Bot’s bindings and retained deliveries; older sessions without that association are not inferred from their titles.

Blank credential inputs preserve stored values; saved secrets are never read back. Authorization QR data and verification codes remain transient. The Bot entry uses Lucide’s official Bot icon. Official platform images keep their original colors and proportions; [asset sources](../../../atlas/evidence/bot-platform-icons/sources.json) identify their official websites. A failed operation preserves the form and reports the Host result; a disconnected feed retains the previous catalog and marks it stale.

Conversations previews native incoming and reply images on request from each row’s Details through the shared resource service. Reply receipts preserve each text/image part's accepted, failed, unknown or cancelled state; a partially accepted reply does not become a successful delivery. The original native conversation remains available beside the preview.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

A stable catalog observable supplies the renderer-bound hook. The existing Remote stream follows Host changes and reconnects through the Gateway; an older query cannot replace a newer stream snapshot. Native model, preset and permission directories use an independent reader. The domain’s sessionIds feed the generic group extension owned by [Workspace UI](../ui-workspace/README.md); the atlas-channel user-source registration consumes the native presentation extension owned by [Conversation UI](../ui-conversation/README.md). The main registration owns non-persistent viewing state and non-sensitive configuration drafts, while credential inputs remain component-local. Global operation feedback lives in the shell overlay, so navigation and deletion do not remove the result. The image resource provider reads one native attachment through the Bot Remote; closing its last preview aborts the read and discards late results. Plugin disposal aborts and drains the catalog stream and ignores late reads.

Bot pages follow the shared [Web UI styling rules](../../../docs/web-styling.md) for dividers, circular status indicators, keyboard focus and touch interaction.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Bot manager

#### What the model sees

The `atlas-channels` panel presents configuration and Host-owned operation results. It adds no model context; admitted input and persona changes reach requests through the channel service.

#### Token effect

Viewing the catalog, managing configuration and refreshing status start no model calls. Host operations that admit channel work have the channel service's normal token cost.

#### KV Cache effect

The UI contributes no model context and preserves the request prefix. The channel service owns the model effects of admitted input and persona changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Account-level platform qualification, supported media and external delivery guarantees belong to the Bot service. This UI never treats an unknown delivery as successful or automatically resends it.

<a id="dev-note"></a>
### Dev Note

None.
