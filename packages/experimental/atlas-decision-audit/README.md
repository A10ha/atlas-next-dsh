---
description: "Store standalone Atlas decision audits in native Session plugin records."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-atlas-decision-audit

English | [中文](README.zh.md)

## Summary

The standalone Atlas bundle uses this adapter with stock DSH. It stores both the frozen Jev input and settlement in native Session plugin records. Decision consumers still require a unique pair within one turn and verify that pair from disk.

File review stores its session settings and observations as a separate plugin record. Before accepting a review, the running service verifies the exact record on disk. Loading the audit history has no effect on authorization.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Install the Atlas bundle to load the adapter with the shared decision service. The Atlas application continues to use its existing event representation. [Atlas bundle](../../../atlas/plugin/README.md) · [Decision service](../../atlas/atlas-decision/README.md)

## Model Experience

None, as the audit records stay outside model context.

#### KV Cache effect

The storage adapter leaves requests and their cache keys unchanged.

## Known Limitations and Deferred Work

- This adapter requires DSH support for experimental Session plugin records. Stock readers can retain and skip the records without Atlas.
- A missing or invalid audit makes the corresponding judgment unavailable to consumers.

<a id="dev-note"></a>
### Dev Note

The [compatibility record](../../../atlas/evidence/dsh-plugin-phase3-2026-12-04.md#后台学习与-jev-判断) identifies the release tested with this adapter.
