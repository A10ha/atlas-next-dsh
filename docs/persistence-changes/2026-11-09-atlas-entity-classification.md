---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-09-atlas-entity-classification

English | [中文](2026-11-09-atlas-entity-classification.zh.md)

## Summary

Adds classify to the Atlas internal memory task message source. The task records a classification request and its first supporting memory ID.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-09-atlas-entity-classification
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-06-atlas-role-generation"
    after: "a80ab2a26f53dea514d0d1515185dd100fb46ee1357a187954556df81978b044"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-06-atlas-role-generation"
    after: "5562c0bfea5a58ec9277c62d94a1c23f1a482fa8d7ffcc07a01c7850396804ab"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-06-atlas-role-generation"
    after: "d717e9e08c3258d4c70f90ee8684707f8ed5de4f7080c6278f5db9899add6bd0"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-06-atlas-role-generation"
    after: "5da51dda8732d7b2c4695f2d3940abc27f97d899063effaa2eb902ddf01b256c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Old prepare and validate records retain their task and memory ID. Older readers already exclude the atlas-memory-task source from owner evidence by its kind, and native session replay retains the model-visible text without dispatching work by this task tag. Existing and new records replay under the same Session format version.

<a id="verification"></a>
## Verification

Focused source eligibility, learning persistence and entity backfill tests passed. The real Web composition routed the synthetic excerpts to the configured Flash model, retained the returned citations and left an insufficiently evidenced entity unclassified.

<a id="dev-note"></a>
## Dev Note

None.
