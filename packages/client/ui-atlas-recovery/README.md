---
description: "Configure local recovery points, review backups and restore the current application after restart."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-recovery

English | [中文](README.zh.md)

## Summary

Manage the current application from Settings → Backup and restore. Set a local directory, opt into automatic backups and choose retention. Review a saved or uploaded backup before confirming replacement at the next application start. The current state is backed up before restore.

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

The [Atlas bundle](../../bundle/atlas-app/README.md) mounts this settings page with its [Host service](../../atlas/atlas-recovery/README.md). The page has no plugin configuration fields; the Host owns the data directory, size limit and persisted backup policy.

Export plugin data downloads the portable archive for import in a DSH profile with the Atlas bundle installed. For archive contents and migration instructions, see [the Host service](../../atlas/atlas-recovery/README.md#use-this-package).

The [standalone bundle](../../../atlas/plugin/README.md) mounts the page as Atlas backup. It offers backup creation, download, verification and import. The preview shows the Atlas data and attachment sizes, the total file count and the checksum. Import requires confirmation. If the import is interrupted, reopening Settings shows the saved archive with an action to continue.

### Settings and saved backups

Back up now writes a manual copy to the saved directory. Directory and schedule edits require Save settings; refreshing or a failed save retains the draft. An external settings revision prompts an explicit reload. The list labels manual, automatic and pre-restore copies and offers download and restore preview. Long lists use five records per page. The automatic backup switch reveals frequency and retention fields; changes take effect only after saving. Directory and retention rules are available beside their fields; restore consequences remain visible before confirmation. Failed reads retain the history refresh when records are available; without a report, the error offers Retry.

### Restore confirmation

Choose a list record or Restore from file. The dialog shows backup time, application version, conversations, file categories, data size and an expandable checksum. A separate trust-and-replacement checkbox enables Restore on next start. Changing files clears the previous confirmation. An unconfirmed restore retains its preview and requires fresh confirmation before retry.

After staging, the settings page shows a persistent restart notice and an explicit cancel action. Restart applies the replacement; the notice does not claim that live data has already changed. Transient operation results use a global Toast that survives closing Settings.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The [browser entry](src/client/index.ts) injects generated Remote operations and a plugin-owned [query model](src/client/model.ts). The [page](src/client/Page.tsx) owns form drafts and file selection. Shared Input, Select, Switch, Checkbox, Tooltip, Modal, empty-state artwork and Toast primitives provide consistent interactions. No component reads Cordis services or implements its own transport.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The [Host service](../../atlas/atlas-recovery/README.md) owns format checks, included files, failure guarantees and restart recovery. The [Web client reference](../../../docs/subsystems/web-client.md) owns rendering and injection.

-----

<a id="model-experience"></a>
## Model Experience

### Data recovery

#### What the model sees

Backup settings, previews and confirmation text in `settings.section` are not model input.

#### Token effect

UI actions start no model calls.

#### KV Cache effect

The UI adds no request prefix. Restored records and conversations affect later requests through their native owners.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The page follows Host limits.

- Directory input is an absolute path on the Host computer, including when the browser runs elsewhere.
- File uploads are bounded before reading. There is no cloud browser, external-workspace backup or historical Atlas import.
- Automatic status is read on opening or refreshing the page; background operation results remain available from the Host.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
