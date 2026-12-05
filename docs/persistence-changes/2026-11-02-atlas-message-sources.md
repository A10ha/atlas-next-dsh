---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-02-atlas-message-sources

English | [中文](2026-11-02-atlas-message-sources.zh.md)

## Summary

Adds the atlas-channel and atlas-memory producer source alternatives to existing persisted message types. Seven reported differences affect agent/inbox/spliced, developer/message, user/message and session/title-llm-request. This reviewed transition retains Session format V4.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-02-atlas-message-sources
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "4d4fd432ce50db0d89735ad573b6f41dbb65f4993bcb4196248a1d83c58230ec"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "3053517187bad850a3e63e9941d7dc54cd57c7f0f8bdcf239d4b56ee29ed08cc"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "565dd359462550ed67bcb6c1cd9e5eadeb35144eed3af591ca661f806098de05"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "d7cfb5ca7c370f55d8d6fe49d81b254078a9b5a7096d23ab359afd41691ae3aa"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing message-source alternatives remain unchanged. Historical records do not need either Atlas source and retain their prior meaning and readability. No header field, event discriminator, message role, content block, surface operation, sequence coordinate or physical JSONL framing changes. The predecessor records and accepted V4 checkpoint remain intact.

The released V4 source admission accepts a nonempty producer-owned kind other than the retired plugin wrapper; it does not consult the installed MessageSourceMap. Native decoding, current Session adoption and re-encoding preserve unknown source JSON without installing its producer. An older V4 reader can therefore retain atlas-channel and atlas-memory metadata and derive their already-recorded ordinary user/developer text. Queued user messages remain ordinary pending messages. Channel sender/node/delivery identities do not grant authority: authentication belongs to ingress, and execution permissions belong to the Agent configuration, not to a replayed source tag.

Memory revision and entry identifiers are producer metadata. Replacement of obsolete recalled content is already represented by existing native surface operations; a reader does not need an Atlas projection to honor those recorded replacements. A source tag neither confirms a candidate nor adopts or executes a method. A reader without Atlas retains the recorded content but does not provide new Atlas recall, correction or validation operations. Those optional product operations require the Atlas service; their absence does not change the native message representation or authorize an alternate interpretation.

The title-request difference is a transitive widening of its generic UserMessage declaration, not a new accepted title payload. Existing native relationship validation still requires one dsh-session-title-llm message and references to earlier human user messages. A title snapshot attributed to atlas-memory or atlas-channel remains invalid. Both read and write opens refuse that input before exposing a handle, leave its bytes intact and publish no successor generation; rejection is not recovery truncation. Ordinary valid title snapshots remain readable.

The supported older-reader behavior is demonstrated with the producer-independent released V4 codec and native JSONL provider in this checkout, not by booting an external old application binary. V3 readers retain their existing refusal of a V4 header. Since supported V4 readers already preserve the added ordinary source metadata and continue refusing unsupported title representations, no new format discriminator or adjacent migration is required.

<a id="verification"></a>
## Verification

rtk proxy node node_modules/vitest/vitest.mjs run packages/session/session-format-v3-to-v4/tests/attribution.spec.ts packages/session/session-format-v3-to-v4/tests/message-sources.spec.ts packages/session/session-persistence-jsonl/tests/native-source-admission.spec.ts --maxWorkers=1: 3 files, 44 tests passed. These existing regressions exercise producer-free attribution, source admission, unknown JSON metadata and storage preservation on both read/write access with plain and zstd files.

An additional isolated synthetic reader check used the exact Atlas source fields in inbox, user and developer message slots, alongside a valid title snapshot. Released V4 encode/decode, native JSONL read/write and detached Session derivation passed for both Atlas sources and the historical user source. Invalid Atlas-attributed title snapshots were refused without file mutation or a new generation: 10 tests passed. Its command was rtk proxy node node_modules/vitest/vitest.mjs run --config atlas/.local/atlas-persistence.vitest.ts; diagnostic output is retained in atlas/.local/atlas-persistence-reader.log. It installs no Atlas producer and reads no user Session.

The initial native persistence-changes --check --json reported exactly seven compatibility-review differences on the four roots named above, with no SessionHeader change. The record is authored with the explicit same-version decision and native-generated after schemas. After recording, rtk proxy node --import tsx scripts/persistence-changes.ts --check --json passed: 65 roots match 20 history records, with zero unacknowledged changes. Source types, SESSION_FORMAT_VERSION and finalized checkpoints are unchanged.

<a id="dev-note"></a>
## Dev Note

None.
