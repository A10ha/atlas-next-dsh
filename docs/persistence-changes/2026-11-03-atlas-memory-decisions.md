---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-03-atlas-memory-decisions

English | [中文](2026-11-03-atlas-memory-decisions.zh.md)

## Summary

Adds distinct internal Atlas learning and method-task message sources, required Jev request/result audits, and required session file-review configuration/observation audits. Decisions and observations record facts without implying knowledge admission, resource permission or successful execution.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-03-atlas-memory-decisions
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-02-atlas-message-sources"
    after: "c54de2e345e4ab4d8e786c1289b28eeadffa319ae3d7f5301fc80ea6360e4676"
    decision: same-version
  - root: "event:atlas-approval/configured"
    previous: null
    after: "e4a0886fa9de1d46f0eed6a14f37ced76fbae2157b0748bdca718ef505330d12"
    decision: same-version
  - root: "event:atlas-approval/observed"
    previous: null
    after: "c7b2e8ba6768f81fae782d6f49d28498481be838a64921a08f9764e7f885fff0"
    decision: same-version
  - root: "event:atlas-decision/requested"
    previous: null
    after: "ebfb1cad94feef369609d3f60af23cd506106f52f79ae5b19dc6f8000fcc6ac2"
    decision: same-version
  - root: "event:atlas-decision/settled"
    previous: null
    after: "4a18ca4f284a0a88a612818c0a604a2b021711fc4862bc6c39b518f6c773897a"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-02-atlas-message-sources"
    after: "6d38343922003b62f0ed352c271d1aa4935f00ac2e677ad8174078c4d76238a3"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-02-atlas-message-sources"
    after: "9ee8db784228af5becbaf95b6d3f681d3668a6922e4278f94adcf43f716a200f"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-02-atlas-message-sources"
    after: "55df1b4c8ce3e74bc8480327dcf2f9d795b247a99957bae15096e5aa85f761e7"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing version-four records retain their discriminators and fields and remain readable. Current readers preserve the new source kinds in ordinary message envelopes; these kinds are never owner-authored evidence and cannot authorize teaching or approval. Existing readers that accept extensible ordinary message source metadata preserve it without acquiring new authority; title-request interpreters continue to require their dedicated source/reference rules. Readers lacking any new required atlas-decision or atlas-approval discriminator refuse the artifact instead of ignoring a decision and continuing execution. Required audit records are not marked ignorable. The current writer version is unchanged because discriminator-based refusal prevents unsafe interpretation. New governance data outside Session logs defaults to manual when absent; old-writer backup downgrades are unsupported and documented separately.

<a id="verification"></a>
## Verification

atlas-learning runtime.spec.ts: six real native-Agent/JSONL/loopback-HTTP cases passed, including consent watermarks, manual review, explicit threshold admission, invalid citations, cancellation/restart and note version replacement. atlas-learning persistence.spec.ts: current reader retains internal sources and all four new event discriminators; removing each required discriminator causes refusal without mutating the input. atlas-decision decision.spec.ts: 24 native Settings/Credentials/HTTP/durable-audit cases passed. TypeScript SDK Jev event projection and Python SDK Jev event projection each passed, preserving abstention and the original main response. Full artifact and aggregate checks are recorded separately in the implementation evidence.

<a id="dev-note"></a>
## Dev Note

None.
