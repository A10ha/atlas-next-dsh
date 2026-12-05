---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-06-atlas-role-generation

English | [中文](2026-11-06-atlas-role-generation.zh.md)

## Summary

Adds atlas-role-generation as the logged producer of tool-free AI role draft input.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-06-atlas-role-generation
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "e3e6a9f2ff9e9902cad84ff238fb5c0fc184b302741262f48892f936de61637c"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "03b5e455efb20d95fc606937afd8b14cf8c9dd704cedc2d38887723f377dca9c"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "0c9dd829ffd75b9d923e4445dcaaf97299a648f6910a763740574a87fbb2153d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-03-atlas-memory-decisions"
    after: "f749941085434e97d29ddefe66b3227dd60c59aeb9a823dea9faecc1edfbcdca"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing message alternatives and Session headers are unchanged. The new source has its own kind discriminator and carries no replacement interpretation of an existing kind. Current readers preserve and replay it as background input; user-input consumers continue to require source.kind=user. Readers that do not recognize this kind must preserve the source object or refuse it, rather than treating it as user attribution. The change keeps the current writer version because no existing discriminator or required field changes.

<a id="verification"></a>
## Verification

The authored SDK atlas-role-generation scenario and keyless replay passed: two native Session logs round-trip, the child has no tool schemas, and explicit save produces the expected role revision and fields. The real Atlas WebUI verifies generation, proposal-only application and native role trial. Six real composition policy tests verify role/resource writes and actual calls.

<a id="dev-note"></a>
## Dev Note

None.
