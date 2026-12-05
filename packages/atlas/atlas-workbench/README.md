---
description: "Save personal materials and read existing workbench backups without creating new ToolFlow runs."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-workbench

English | [中文](README.zh.md)

## Summary

Save notes with colors, pins and file references. Existing ToolFlow definitions and run records remain readable in catalogs and backups. This service does not expose ToolFlow tools, editing, review or execution. Use native DSH sessions and trajectory to inspect current tasks.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The Atlas bundle mounts this service with storage-domain. Open Memory library → Materials to edit notes. Writes require the observed version; stale edits fail without overwriting a newer record. Existing note IDs, colors, pins and file references are retained. Global quick notes use these same records and revision checks; no separate note store is created.

Save as material reads the exact assistant message through native session-query. The Host constructs its source snapshot and verifies native image attachments before committing one material. Text, task lists, tables, code and image references remain Markdown. Editing and conflict copies retain the original source and owned image references. Image previews require the material or draft ID and an image it owns; arbitrary attachment reads are rejected. `uploadImage()` admits browser-provided bytes through native attachments and stages their ownership without creating a note or starting learning. A successful versioned save adopts only staged images referenced by its content. New conflict copies may also adopt the source draft’s referenced uploads while retaining that draft’s ownership. Cancellation stops claiming the upload and waits for native writes to settle.

`sourceAnswerSeq()` resolves the saved Session and assistant message IDs to the original event sequence for navigation. It requires access to the source Session. If the Session or answer is unavailable, the material and its source snapshot remain readable.

The `captureEnabled` live preference defaults to `true` and is exposed by the client in General settings. Disabling retains saved materials. `captureSaveDelayMs` is a live value projected to the client for the input debounce (600 ms by default, 100–10000 ms). Deployment configuration can override it; no ordinary user form is shown.

Export, validate and restore retain the existing versioned backup format, including historical definitions and run records. Restore rejects conflicts and is repeatable with the same backup. Unfinished historical runs become interrupted; startup never resumes their effects. The retired tools, methods and provider have no replacement entry. See the [upgrade guide](../../../docs/upgrade-guide/v0.2.2-alpha.2/atlas-ui/guide.md).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The authoritative `atlas_workbench` storage domain retains its name, version and tables. [index.ts](src/index.ts) owns compare-and-set note writes, serialized mutation and backup compatibility. [graph.ts](src/graph.ts) validates historical definitions without compiling or executing them. The [client plugin](../../client/ui-atlas-workbench/README.md) contributes materials inside the memory library.

Successful note writes and deletions publish `atlas-workbench/note-changed` after storage commits. Restore publishes a null identity, invalidating active material work without importing historical notes. Observer failures do not turn an already committed note write into a failed save. The optional [learning service](../atlas-learning/README.md) rechecks permission and note versions before extracting or submitting proposals.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Materials and retained records

#### What the model sees

`saveNote()` and the material/backup controls register no model-facing tools or prompt content. Confirmed memory recall belongs to the memory service.

#### Token effect

This service starts no model requests. When separately authorized, the learning service may extract knowledge from newly saved materials; backup restore does not authorize extraction.

#### KV Cache effect

These operations do not change a Session's prompt prefix. Any later recalled content belongs to memory selection.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Historical ToolFlow definitions are readable but cannot be edited or executed. File references are saved paths; external file bytes are not included in this domain's backup. Material business backups include image references and source snapshots; image bytes live in native attachment storage and require the complete application backup. Deleting a source conversation does not remove a saved source snapshot or its image bytes.

<a id="dev-note"></a>
### Dev Note

None.
