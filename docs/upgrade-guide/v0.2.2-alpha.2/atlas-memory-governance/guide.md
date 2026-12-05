---
kind: upgrade-guide
description: "Atlas memory uses explicit future-source learning permission and retractable conversation management."
---

# Atlas memory learning and decision audits

English | [中文](guide.zh.md)

## Change

Atlas memory recalls related confirmed records instead of injecting every visible record. Conversation teaching, correction, scope changes, enabling, disabling and forgetting use the current owner message and exact observed record versions. External channel messages cannot manage the owner's memory. Read results use replaceable memory context; later corrections and forgetting retract that context from future requests and auxiliary summaries. Native historical logs retain their own data-retention rules.

New chat proposals inherit the project or, outside projects, the chat. Existing scopes persist. Background learning defaults to manual. Conversation and note permissions apply only to new sources after consent. Review mode creates pending proposals; automatic admission additionally requires an enabled Jev knowledge connection and an explicitly calibrated deployment threshold. Existing capture restrictions remain effective. Temporary conversation prefixes and forgotten evidence remain excluded from later learning. Restore pauses background work and expires pending admission instead of replaying it.

Session file review is configured separately from resource access through the native permission menu. It supports off, shadow and limited automatic review of confined native `write` and `edit`. Shell, PTC and unsupported effects remain outside automatic coverage. Connection changes revoke old uses and drain admitted effects; restart, fork and plugin reload do not restore automatic permission.

Atlas adds internal learning and method-task sources plus required decision audit events. Current readers still open old Sessions. Older readers safely refuse unfamiliar required events. Memory backups retain their version and add optional governance metadata. Older writers can discard exclusions.

Methods separate owner adoption from optional sample checks; follow the [practice adoption guide](../atlas-method-adoption/guide.md).

Confirm fact changeovers in Pending review. Previous periods and evidence remain available. Known-by history starts at upgrade.

## Migration

1. Upgrade runtime and SDK consumers together. Keep the original backup when testing another runtime.
2. Open Memory settings and review the learning mode, future conversation/material permission, selected native model and any existing capture restrictions. No historical scan starts automatically.
3. In Models and providers, configure the shared Jev endpoint, pinned model, native credential reference and separate purposes only if required. Connection testing uses fixed synthetic text. Leaving the connection disabled preserves manual review.
4. Review a new proposal against its source and confirm the saved result. To calibrate automatic admission, configure `atlas-learning.minimumProbability`; remove a configured zero to keep proposals pending, or set a calibrated value in (0, 1]. Review mode skips Jev admission requests.
5. Verify a conversation correction and forgetting operation. Check their receipts and use a later related request to confirm that the current knowledge is recalled and forgotten knowledge is excluded. Interrupted learning remains paused until an explicit retry.
6. Open the session permission menu → Additional tool review. Check tools in the submenu, then choose a mode; selections save immediately. Start in shadow mode. Automatic mode requires the tool purpose and calibrated `atlas-approval.thresholds`; the resource permission must remain unchanged.
