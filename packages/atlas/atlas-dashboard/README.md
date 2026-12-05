---
description: "Read current Atlas configuration and activity without probing optional services."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-dashboard

English | [中文](README.zh.md)

## Summary

The Atlas dashboard aggregates small, read-only facts from the memory, learning, decision, resource, Bot and recovery owners. It exposes authorized running Session ids for background activity counts. Each source retains responsibility for its operations and failures.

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

The Atlas bundle installs this service with its existing owners. `atlasDashboard.snapshot()` reads current facts, and `atlasDashboard.watch(signal)` streams an initial snapshot and coalesced updates. The owner calls `checkModel(provider, model)` to check a saved route. The official DeepSeek API uses authenticated account availability. Other routes use the owning adapter’s model directory. The result names the type and outcome of the check. `modelCheckIntervalMs` defaults to 60 seconds and shares recent results across windows. `modelCheckTimeoutMs` defaults to 10 seconds.

The standalone bundle supplies the audit Session classifier for its host. Auxiliary model calls stay outside the running-conversation count.

A fact that cannot be read is individually unavailable. The other facts remain usable. Snapshots include counts, modes, timestamps, scoped vector coverage, preparation and entity-classification progress; they exclude credentials, network endpoints and business content. Session-scoped preparation, classification, learning activity and running agents are filtered through the caller’s Remote access policy. Classification remains one logical task across its model requests; its internal Sessions are excluded from running-conversation counts.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[index.ts](src/index.ts) subscribes to owner notifications and shares no polling timer or durable store. Memory reads avoid embedding-cache pruning and catalogue copies; recovery reads avoid listing backup contents. Model observations keep only the latest request result, time and activity per accessible Session in memory. MCP summaries include display names and classified failures, count enabled services across current Agent handles and report probe results separately. Bot connection state and reply pause state are independent. Cancelling the observer only releases the observer.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The [companion status component](../../client/ui-atlas-dashboard/README.md) defines the other side of the feature.

-----

<a id="model-experience"></a>
## Model Experience

### Live status reading

#### What the model sees

`atlasDashboard.checkModel(provider, model)` queries official account availability or a provider model directory. It sends no conversation content.

#### Token effect

Status checks use no inference tokens.

#### KV Cache effect

Status checks create no model request and have no KV-cache effect.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Configured means saved configuration is present; only the owner’s observed connection result establishes connectivity.
- A readable directory establishes catalog membership. Actual conversation requests supply separate inference results.
- The aggregate deliberately carries no memory, message, tool or backup contents.

<a id="dev-note"></a>
### Dev Note

None.
