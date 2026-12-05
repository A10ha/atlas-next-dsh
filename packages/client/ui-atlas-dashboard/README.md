---
description: "Inspect live feature status in a compact icon-only header."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-dashboard

English | [中文](README.zh.md)

## Summary

Seven indicators show the conversation model, memory, background work, decisions, MCP, Bots and backup. A pulsing dot on Background activity signals active learning. Open the indicator for the current status and learning settings. On macOS, drag the empty area of the status bar to move the window.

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

The Atlas bundle mounts this plugin in `main.status`. The `retryIntervalMs` setting controls the active window’s model refresh and status-stream retry interval (default 60 seconds). Select an icon for live details and navigation to its feature.

On stock DSH `0.2.2-rc.5`, the bundle adds the top-bar slot and reads the default model through the native Session Remote.

Desktop buttons are 32px with 16px icons. Touch buttons are 40px, and the drawer layout reserves space for the sidebar toggle. Memory details show current vector coverage for the visible preparation scope, or personal memories when no task is visible. An active preparation shows its actual prepared/total count and progress; it never blocks the rest of the application. Counts refer to the task’s exact scope and configuration revision. Counts sit beside their icons on a single line using tabular digits. When space is tight, long counts truncate; the tooltip and details retain the exact numbers.

Green means available, amber partly available, red unavailable, and blue marks activity independently. The model indicator names official API connectivity or catalog membership for the selected route. Actual conversation requests provide a separate result. When the connection drops, the bar withdraws old readings until a fresh snapshot arrives.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[index.ts](src/client/index.ts) owns the native registrations and one cancellable status stream. [model.ts](src/client/model.ts) rejects stale reads and frames. [projection.ts](src/client/projection.ts) derives six domain instruments; [Dashboard.tsx](src/client/Dashboard.tsx) combines them with native model and Session state. All text belongs to typed English and Chinese dictionaries. Other languages use the locale service’s English fallback. Details open below the icon on desktop or at the bottom on narrow screens. The nonmodal card follows live updates, separates observation time from recorded checks, and links to the owning feature.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The [companion status component](../../atlas/atlas-dashboard/README.md) defines the other side of the feature.

-----

<a id="model-experience"></a>
## Model Experience

### Live status reading

#### What the model sees

The status bar calls `atlasDashboard.checkModel(provider, model)` to read provider metadata without sending conversation content.

#### Token effect

Status checks use no inference tokens.

#### KV Cache effect

Status checks have no KV-cache effect.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Background work counts running non-current conversations, semantic preparation, entity classification and recovery operations. Classification counts once across its isolated model requests. Paused classification keeps progress and links to the task controls.
- Model checks refresh while the window is visible and when it regains focus or the network reconnects. The Host shares recent results across windows.
- A failed status source is identified separately from a check in progress.
- The plugin depends on the Atlas bundle’s owning pages.

<a id="dev-note"></a>
### Dev Note

None.
