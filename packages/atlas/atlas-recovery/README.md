---
description: "Current application recovery points, automatic local backups and restart-safe restore."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-recovery

English | [中文](README.zh.md)

## Summary

Create recovery points for the current application, including conversations, attachments, memory, methods, notes, roles, managed resources and settings. Choose a local backup directory and an optional automatic schedule. Review a backup before replacing the current state at the next start. Credentials and external workspace files stay on the current computer.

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

Open Settings → Backup and restore in the [Atlas application](../../bundle/atlas-app/README.md). Back up now saves a manual copy in the configured directory. Restore accepts a saved copy or an uploaded current-application JSON file; it does not require an empty home.

To move Atlas data to DeepSeek Harness, choose Export plugin data in the same page, then import the downloaded archive in the target profile's Atlas backup page. The export includes the portable domains below. Conversations, application settings and credential values stay in the source application. Configure credentials and external Skill directories again in the target profile.

The [standalone bundle](../../../atlas/plugin/README.md) supplies a domain backup driver for memory, workbench data and note images, Atlas roles, managed Skills and MCP connections, Bot records, and Atlas usage. The profile owner can create, download, verify and import these archives. Import verifies the archive and its destination, saves a safety backup and records the exact archive locally before writing domain data. If a write fails, completed writes remain and the owner can retry the same archive. The driver checks each domain for conflicts before writing. Entire application restore uses the Atlas startup transaction.

### Configuration and coverage

The Atlas bundle supplies `home`, `maxBackupBytes`, `pollIntervalMs` and `defaults`. The complete row is maintained in [the bundle patch](../../bundle/atlas-app/cordis.patch.yml).

| Field | Default | Meaning |
|---|---|---|
| `home` | Required | Current application data directory |
| `maxBackupBytes` | Required | Complete JSON document byte limit |
| `pollIntervalMs` | Required | Idle and deadline check interval |
| `defaults.directory` | Required | Initial local destination |
| `defaults.automatic` | Required | Initial opt-in state |
| `defaults.intervalHours` | Required | Backup interval, 1–720 hours |
| `defaults.keepCount` | Required | Automatic copies retained, 1–365 |

The shipped policy is off, every 24 hours when enabled, and seven automatic copies. Changing the destination leaves files in the previous directory. Only valid automatic copies are rotated after a new copy succeeds; manual, safety and invalid files remain.

### Restore and failures

Restore verifies the selected document and its SHA-256 digest, saves a safety copy, and stages the replacement without changing live data. Restart applies the staged files before plugins open them. Required-plugin startup failure rolls back the files; originals also remain under `recovery/restores/` after a successful switch. Cancel pending restore before restart to keep the live state. Changes made between staging and restart are retained in the original directories, but do not appear in the restored state.

Bots are stopped and active automation tasks are paused after restore. Pending platform deliveries become unknown rather than being sent again. Native conversation generations are copied byte for byte. Credentials, environment files, installed packages, caches, external Skills and workspace files are excluded. Backup files contain personal content and managed Skill files; keep them private. This format does not import historical Atlas domain-only packages.

Automatic backup waits for idle Agents and records failures in its persistent status and default logs. A failed read, invalid path, changed preview or oversized document rejects the operation. Failed or unreadable files are retained for inspection.

`activitySummary()` exposes cached automatic-backup preferences, operation state and timestamps without listing backup records. `atlas-recovery/status-changed` follows operation start, completion and preference changes.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The [service](src/index.ts) flushes native Session writers and holds the storage-domain write queues while capturing application-owned files. Native setting schemas redact secret fields. The [startup preparation](src/restore.ts) installs staged directories through a resumable journal and returns commit/rollback callbacks to the profile launcher. The [snapshot parser](src/snapshot.ts) rejects path traversal, links, collisions, invalid base64 and checksum mismatches.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The [Client](../../client/ui-atlas-recovery/README.md), [native storage](../../storage/storage-domain/README.md) and [profile startup](../../boot/app-boot/README.md) own presentation, write queues and startup sequencing.

-----

<a id="model-experience"></a>
## Model Experience

### Data recovery

#### What the model sees

`ctx.atlasRecovery` exposes no model tools, modifies no model requests and sends no data to a remote service.

#### Token effect

Backup and restore make no model calls. Restored records affect later requests through their existing owners.

#### KV Cache effect

Restored Session generations retain their request history. Later memory and role selection can change future request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Application recovery has explicit limits.

- The current product layout stores data in `storages`, `sessions`, `attachments` and `managed-skills` under one home; custom storage providers and external roots need separate backup.
- Use one application instance during backup and restore. Backup does not coordinate writers in other processes.
- Documents are bounded JSON files without streaming, encryption or cloud synchronization. Manual and safety copies need manual disk-space management.
- Browser-local layout preferences, installed plugin code, credentials and external file contents are outside the snapshot. Missing external dependencies must be configured separately.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
