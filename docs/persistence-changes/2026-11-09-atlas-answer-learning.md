---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-09-atlas-answer-learning

English | [中文](2026-11-09-atlas-answer-learning.zh.md)

## Summary

Adds feedback to the Atlas internal memory-task message source for isolated answer learning.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-09-atlas-answer-learning
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-09-atlas-entity-classification"
    after: "07d9c5a7db43fd2026645aca73baefe7ef9c15397fe8d81010dbc696169e5593"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-09-atlas-entity-classification"
    after: "af981d6f0e6b95ce44e252e03a082e629904dbc2929275cb6434d4cdaaee61af"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-09-atlas-entity-classification"
    after: "62c1d02259b0c6d1a385d35857d8dcee924139299e65d125cbeb8a59bc2fb728"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-09-atlas-entity-classification"
    after: "e5acaab0792f48418a0d535c2218b2a898dcce8eb5db9f99b2ce2c5857d9564f"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Earlier tasks retain their meanings. Existing readers exclude internal tasks from owner input using the source kind. Replay preserves the recorded prompt and never dispatches a task from its tag, so both generations use the same Session format.

<a id="verification"></a>
## Verification

The answer feedback regression exercised an isolated model call, source review, native rating changes and cancellation. Existing generic message feedback tests continue to pass.

<a id="dev-note"></a>
## Dev Note

None.
