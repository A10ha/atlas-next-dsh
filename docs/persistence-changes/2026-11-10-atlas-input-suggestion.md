---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-10-atlas-input-suggestion

English | [中文](2026-11-10-atlas-input-suggestion.zh.md)

## Summary

The prompt that generates a suggested follow-up records the source kind `atlas-input-suggestion`, the original Session ID, and the completed turn number in a separate Agent Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-10-atlas-input-suggestion
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-09-atlas-answer-learning"
    after: "469061a8265be77aed037c4eeff58de9756d123a2b17b5d9f0c53c6e17650b0f"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-09-atlas-answer-learning"
    after: "1a6ef17222f523b3f7496333e509c4afe68616d22cd56f0dc53aca3c426085f9"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-09-atlas-answer-learning"
    after: "cf625768d5fcb0ea96ce726964e3d0cab6ba568d6d87d6c0714582ae6d7839ea"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-09-atlas-answer-learning"
    after: "ca501e376ea6173d2d80972169aff6bbb30f635cbd69c359aa5027a8b946c2cd"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing message sources retain their meanings. Readers without the suggestion feature preserve an unfamiliar source object and its message content during replay. The source identifies why the internal prompt was recorded and grants no authority to send a message. The suggestion service selects human prompts by the existing `user` source kind.

<a id="verification"></a>
## Verification

The suggestion context tests exclude internal prompts and incomplete turns. The V4 relationship tests reopen a message with an unfamiliar source kind and verify that its metadata survives.

<a id="dev-note"></a>
## Dev Note

None.
