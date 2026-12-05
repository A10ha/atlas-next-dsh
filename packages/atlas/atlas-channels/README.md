---
description: "Atlas channel nodes, authenticated platform adapters, identity routing and DSH-backed Bot execution."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-channels

English | [中文](README.zh.md)

## Summary

Connect QQ WebSocket, QQ signed webhook, WeCom AI Bot and Weixin OC accounts to Atlas. Configure Bot routing and permissions, authorize Weixin by QR code, inspect real delivery receipts, and take over a Bot conversation in Atlas. Conversations retain their DSH history across restarts, while duplicate ingress and interrupted delivery never trigger automatic resending.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The Atlas bundle mounts `ctx.atlasChannels`; configure nodes and credentials in [the channel workbench](../../client/ui-atlas-channels/README.md).

The standalone [Atlas bundle](../../../atlas/plugin/README.md) mounts the same service in stock DSH. It uses the native WebServer, Session, credential store, and subagent tree API for live ownership. Platform destinations, Bot configuration, and delivery history use the selected DSH home.

### Configuration

All transport policy fields are required in the mounting composition.

| Field | Meaning |
| --- | --- |
| `pathPrefix` | Dedicated callback and ABP route prefix. |
| `maxBodyBytes` | Maximum callback body and ABP frame size. |
| `replayWindowMs` | Permitted platform event timestamp distance. |
| `requestTimeoutMs` | Request, handshake and receipt deadline. |
| `approvalTimeoutMs` | Maximum wait for a Bot permission decision, including prompt delivery. |
| `retryMinMs`, `retryMaxMs` | Connection backoff bounds. |
| `heartbeatMs` | ABP ping/pong interval. |
| `maxHistory` | Visible channel delivery retention count; dedup markers remain. |
| `authorizationTimeoutMs` | Total deadline for one Weixin QR authorization. |
| `authorizationPollIntervalMs` | QR status polling and verification-code waiting interval. |
| `mediaCdnOrigin` | Origin of the Weixin media CDN; requests stay on this origin. |
| `mediaMaxBytes` | Maximum encoded bytes per downloaded or uploaded image. |

Node configuration selects a DSH workspace, provider/model, agent preset, permission preset, persona and an optional allowed-tool list. An empty list permits no tools; `null` retains the preset's tool set. Presets configure their own Skill/MCP capabilities, and scoped restrictions cannot grant capabilities absent from the DSH composition.

While Bot work owns the conversation, ordinary clarification and choices use text replies in the same Session. Ordinary blocking and timed forms fail immediately with `CHANNEL_INTERACTION_UNAVAILABLE` and instructions to ask in text. Permission requests and single approval-intent questions instead send the operation and a fresh approval ID to the Bot. Reply `确认 <id>` to allow that action once or `拒绝 <id>` to reject it; `/approve <id>` and `/reject <id>` are aliases. Only the original sender on the same node, conversation, scene and target can decide. Wrong, expired and repeated IDs do not authorize an action; silence, cancellation, pause, stop and restart grant nothing. Permanent grants are not offered. Native permission requests from runtime-owned child Agents use the same Bot; independent desktop Agents retain their answerers. Desktop takeover remains optional.

Approval replies bypass the ordinary execution queue and its inflight limit. They are deduplicated and retained in Bot history without starting another model turn. The existing operation continues after its decision and replies using the latest accepted message context; its final result also settles the accepted approval reply records. An invalid approval command receives correction instructions. Native requests retain their approval audit. Pending approval matching remains process-local; recorded IDs confer no permission after restart. Prompt delivery must succeed before a confirmation can grant access. WeCom finishes the prompt stream and delivers the continued result on the approval reply's stream; QQ assigns increasing reply sequence numbers.

`globalWorkspace: true` selects global reading across directories accessible to the operating-system account. Saving resolves `cwd` to the account's home directory and selects the native `read-only` permission preset; this preset must enforce the read-only sandbox. New conversations start in the home directory without registering it as a project workspace. Absolute paths address other directories. Operating-system access restrictions still apply. Omitted or false values retain the specified workspace; changing this mode starts a new conversation for subsequent input.

The Bot page creates nodes stopped. Start and stop explicitly control the connection; pausing replies retains the connection, cancels active Bot work and records later input for manual handling without waking the model. Resuming replies processes new input and does not automatically replay held messages. On launch, enabled Bots reconnect in their saved running or reply-paused mode. Stopped and disabled Bots stay disconnected. Changing the workspace or preset assigns a fresh DSH Session to subsequent input because DSH locks presets after a Session starts. Existing logs remain available. Model, persona and tool-list changes reach the next request of an existing Bot conversation.

`putCredentials` writes `secret`, `token`, `aes_key`, `bot_token` or `abp_token` through DSH credentials. Configuration, catalog, backups and diagnostic status contain no credential values. Weixin message context tokens exist only during the admitted operation and are excluded from persisted channel records.

For a saved Weixin Bot, `startAuthorization` obtains a real QR code and starts a bounded status operation. `submitAuthorizationCode` supplies a platform-requested code; `cancelAuthorization` stops and drains the operation. Authorizing does not start message reception. Cancellation, replacement, configuration changes, deletion and unloading prevent an old platform response from committing credentials. A credential write that has already started settles before cancellation completes: a successful write remains confirmed, and cancellation returns `authorization-confirmed` instead of claiming it was cancelled. QR content and verification codes are transient and excluded from the Bot backup. Polling redirects are restricted to the configured origin or HTTPS Weixin hosts; a confirmed API origin that differs from the configured one is rejected explicitly.

`followCatalog` streams the initial catalog and subsequent state changes through the existing Remote connection. It publishes credential-presence flags, temporary authorization state and connection evidence; aborting or returning the iterator releases its listener. Webhook listeners remain `waiting-callback` until a valid signed/decrypted platform request arrives. A Weixin connection becomes ready only after a successful authenticated updates response. A credentials-only WeCom test reports `callback-credentials-present`, which does not establish public callback reachability.

Weixin images are downloaded, decrypted and validated by the native attachment service before message admission. Image input requires a model that declares image support. Replies can include native assistant image blocks and image files explicitly submitted by `present` in the current turn; file reads retain the Agent's scoped filesystem permissions. Presented images are identified by their bytes, including native attachment files without extensions; unsupported files fail before any reply is sent. The delivery records a separate result for text and each image, preserving successful receipts when a later part fails. `imagePreview` reads only attachment references owned by the selected delivery; reply indices refer to the complete `replyParts` array.

`activitySummary()` distinguishes configured nodes, expected connections and connected Bots set to reply, with reply-pause and failure counts without reading deliveries. `atlas-channels/status-changed` follows the existing catalogue notifications; pausing replies does not imply a disconnected transport.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Platform and ABP behavior

QQ native nodes obtain an access token, connect to the platform gateway, identify, exchange heartbeats and reconnect with bounded backoff. QQ webhook nodes verify Ed25519 signatures over the exact timestamp and body, answer the platform challenge and reject stale events. WeCom nodes verify SHA1 signatures, decrypt AES-CBC messages for the configured receiver, return an initial encrypted stream and serve the final response on the platform's stream refresh. Weixin nodes poll authenticated updates and advance their persisted cursor only after ingress is durably admitted.

The dedicated ABP endpoint is `<pathPrefix>/abp/<node-id>` on the existing DSH WebServer. Upgrade requires the configured bearer credential. Envelopes use `version: abp/1.0`, `hello`/`hello_ack`, `heartbeat`/`ack`, and the canonical `event.message` session, sender and message fields. DSH replies use `result.final` with `reply_parts` and the corresponding message's trace ID. Each approval prompt needs its own delivery receipt; the final result uses the confirmation message's trace. The adapter must acknowledge actual platform delivery with `accepted: true` and a nonempty `receipt`; receiving or sending a WebSocket frame alone never creates a successful delivery record. Ping/pong, handshake timeout, message freshness, exact node/platform identity and max-inflight admission remain enforced across reconnects.

ABP upgrades and signed platform callbacks use protocol credentials. Bot management RPCs use DSH session authentication.

Routes match source node, conversation, sender and optional regular expression, ordered by priority. Existing conversations keep an available target. Unavailable targets fall through matching rules and then the source Bot. Platform account/node identity participates in every deduplication key. Deduplication markers outlive the bounded visible history and survive restart.

The Bot domain also retains the native Session ids it has bound, independently of current bindings and bounded delivery history. `catalog.sessionIds` supplies this identity set for dedicated UI sections. Changing a workspace or preset, clearing delivery history and restarting preserve earlier members; no Session log is copied or moved. Legacy data without the retained set derives ids from surviving bindings and deliveries; ids already absent from both cannot be reconstructed without additional evidence. Explicit backup restoration replaces the set with the restored identities.

Desktop takeover cancels and drains channel-owned work. Later channel input remains queued in the same DSH Inbox without waking the model or sending a platform reply. Returning control to the Bot permits later messages to drive the ordinary DSH loop. Deleting a node stops its work and removes routes and bindings; its DSH conversations and historical delivery records remain independent.

### Persistence and failures

If a Bot turn fails before its first step, its input survives Host shutdown and runs on the next wake. Redelivery of the same platform message ID is deduplicated. The recovered turn stays in the original Session. Its reply, files and approval requests are never sent to the next sender.

The `atlas_channels` DSH storage domain owns atomic channel-state updates. A delivery progresses through received, running and delivering. A real HTTP result, completed encrypted callback response or explicit adapter receipt commits delivered. Cancellation before transmission commits cancelled. Restart preserves deduplication and marks unfinished Bot execution and uncertain external delivery unknown. Unknown deliveries do not automatically replay.

The inbound ABP acknowledgement follows durable channel admission. For a conversation still under desktop takeover, reopening the same Session restores accepted input that did not reach the native queue before a process crash. Atlas checks the original enqueue records, including messages later consumed or discarded, and flushes the native queue before marking handoff complete. Recovery keeps the original delivery identity and does not wake the model. If queue persistence cannot be confirmed, check the Session inbox before asking the sender to send the message again.

Weixin sends follow the platform's optional result fields: a successful HTTP response containing a valid JSON object without an explicit error records delivery, including `{}` or a response containing only `message_id`. Malformed JSON, network loss and timeouts leave the send outcome unknown; an explicit credential-expired response stops polling and requires reauthorization. CDN upload success requires HTTP 200 and the final `x-encrypted-param` header. Media redirects and foreign CDN origins are rejected. Interrupted reply parts retain completed receipts, mark an in-flight part unknown, and cancel unsent parts.

`exportBackup`, `validateBackup(document, forRestore?)` and `restoreBackup` are internal composition APIs without Remote or tool exposure. The Atlas application portable export uses the target preset IDs for Bot configuration. Restore accepts only an empty domain or the same normalized backup, stops every node, clears the legacy `autostart` field, removes transient cursors and marks unfinished deliveries unknown. `forRestore: true` performs the same empty/idempotent preflight. Credentials require separate user configuration. Bot backups contain native image references, not image bytes; preserve the native attachment data directory with the Session data. Platform download parameters and image keys are excluded.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [DSH architecture](../../../docs/architecture.md): the execution and Session owners.
- [Channel workbench](../../client/ui-atlas-channels/README.md): configuration and takeover UI.
- [Credentials](../../credentials/credentials/README.md): secret storage and lookup.

-----

<a id="model-experience"></a>
## Model Experience

### Authenticated channel input

#### What the model sees

The platform's text and admitted native image references enter the normal DSH Inbox as an `atlas-channel` user message naming its node, delivery, sender and conversation. Persona and global read-only workspace guidance use scoped prompt sections. Channel execution adds a logged instruction to ask ordinary questions in final text replies and wait for explicit Bot permission decisions; it is released when execution settles. Ordinary forms return text-question guidance. Permission consumers receive their native decision or original approval-option label. Approval commands stay out of the model Inbox; resulting tool output and the existing approval audit preserve the decision. No answer or grant is fabricated.

#### Token effect

Each admitted message adds its text and supported images to the conversation; image token accounting depends on the selected provider. A configured persona and fixed channel interaction guidance contribute text to the current system prompt. Duplicate deliveries, connection management and delivery receipts cause no model request.

#### KV Cache effect

Conversation history grows through the standard DSH Session log. Persona or model changes can change the next request prefix; platform reconnection and duplicate ingress leave the logged model context unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Real platform accounts and real model credentials have not been exercised; isolated protocol servers and a controlled model verify the four shipping protocol paths. QQ's platform permissions, WeCom callback reachability and Weixin account eligibility still require account-level qualification.
- All adapters support text; native image reception and replies are available for Weixin. Audio, video and arbitrary files are outside this delivery. An existing Weixin Bot token remains available as an alternative to QR authorization.
- Unknown delivery outcomes require operator investigation and are never automatically resent. A platform `binded_redirect` response without a newly issued credential reports an existing binding rather than assuming that this Bot owns it.
- ABP adapters must implement the explicit receipt extension described above; a legacy peer that returns an unverified final payload cannot claim platform delivery.

<a id="dev-note"></a>
### Dev Note

None.
