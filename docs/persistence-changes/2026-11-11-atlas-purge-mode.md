---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-11-atlas-purge-mode

English | [中文](2026-11-11-atlas-purge-mode.zh.md)

## Summary

Records explicitly selected Purge mode and the exact permission values to restore on exit.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-11-atlas-purge-mode
baseline: false
changes:
  - root: "event:atlas-purge/state"
    previous: null
    after: "3a5fa7b5784208b72989208dc8006f301948ea432797c4962dac48797da21573"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Sessions without atlas-purge/state remain inactive. The new discriminator keeps these records separate from existing event payloads. No committed generation or existing event is rewritten. Permission changes and model context continue through native logged operations. Projection replay does not start model requests or tools.

<a id="verification"></a>
## Verification

Focused Purge and role-template Loader tests pass (15 tests), including permission restoration, cancellation, failed restoration, replay and teardown before Session writer closure. The owning package TypeScript build passes.

<a id="dev-note"></a>
## Dev Note

None.
