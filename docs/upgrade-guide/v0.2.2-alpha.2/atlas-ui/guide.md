---
kind: upgrade-guide
description: "Atlas replaces the workbench and ToolFlow operations with memory materials and native execution views."
---

# Atlas navigation and ToolFlow retirement

English | [中文](guide.zh.md)

## Change

The Atlas composition places workspace sessions before feature navigation. Plugin management moves to Settings → Extensions, recovery moves to Settings → Backup and restore, and Usage statistics is a separate settings page alongside Models and providers. Other DSH compositions retain their default sidebar order and Plugins entry.

The standalone workbench, ToolFlow editor/history and execution APIs are removed: `atlas_toolflow_list`, `atlas_toolflow_draft`, `atlas_toolflow_run`, `atlas-flow-step`, and flow write/review/delete/run/cancel methods. Use native workflow, tools, subagents, sessions and trajectory.

`atlas_workbench` storage, notes, historical definitions and run records remain readable. Restoring backups does not enable ToolFlow; no data deletion is needed.

Memory library combines memory and materials with compact details; source, changes, relations and checks open on demand. Editing uses a separate workspace. Methods use a description and selected native model to prepare steps and an independent JSON check; passing requires explicit adoption. Old phrase checks remain readable. Backups include optional method plans; editing or rollback requires rechecking. See the [memory UI reference](../../../../packages/client/ui-atlas-memory/README.md).

Quick note becomes a nonmodal, movable and resizable overlay with autosave. Closing retains the current draft during the app lifetime. Saved notes remain materials. Settings → General → Quick note controls `atlas-workbench.captureEnabled` (default `true`); `captureSaveDelayMs` controls the deployment's autosave delay (default `600`). Existing notes and their hidden color/pin values remain intact.

Models and providers preserves saved choices, otherwise starts unconfigured. Balances use native credentials and manual refresh; failures never mean zero. Separate embeddings default off. Usage statistics supports models.dev pricing in CNY; automatic sync defaults off. Manual edits take priority; missing prices remain unpriced. `atlas-costs.mode: monitor` creates no billing entries or budget admission; backups remain readable. [Bot management](../atlas-bots/guide.md) owns IM setup. Validate and confirm restores; retain interrupted files.

## Migration

1. Open existing notes under Memory library → Content, then select the Material filter. Use the session's native trajectory to inspect execution.
2. Replace calls to the removed ToolFlow tools or service methods in your own integrations. Do not resubmit saved definitions to another executor automatically; review any intended task before running it through native capabilities.
3. Remove the obsolete `provider` option from custom `atlas-workbench` rows in `cordis.patch.yml`. Retain the service if you use its materials or backup APIs.
4. Verify that materials can be edited and a backup can be previewed. Historical definitions and run records remain in backup data without creating new execution entries.
5. Inspect Models and providers → Memory embeddings before enabling semantic recall; configure an embeddings endpoint and model rather than a chat model. Review the text-transmission notice and test the saved connection. Existing Atlas budgets no longer block calls in monitor mode.
6. Create methods in Memory library → Methods → New; the reply toolbar shortcut is removed. Select a native model, describe the method, check its JSON example and explicitly adopt. Disable Quick note in General if unwanted; refresh Content to verify saved text.
