---
kind: upgrade-guide
description: "Current application recovery points replace the Atlas domain-only backup format and empty-directory import."
---

# Current application recovery points

English | [中文](guide.zh.md)

## Change

Settings → Backup and restore saves current application recovery points, including native conversations, attachments, roles and managed resources. The `atlas-next-snapshot` JSON format replaces `atlas-backup` domain packages. Restore replaces current data after restart and retains the original directories; it no longer imports into empty domains. The old diagnostics and export Remote methods are removed.

The standalone Atlas bundle uses `atlas-next-plugin-snapshot` for domain import. `RestoreResult.restartRequired` is `true` when the application has staged a restore and `false` when the standalone bundle has completed a domain import.

## Migration

1. Keep existing domain-only backups separately; the current restore page does not import or convert them. Existing application data stays in place after upgrading.
2. If overriding the `atlas-recovery` row, copy its complete current configuration from the [Atlas bundle patch](../../../../packages/bundle/atlas-app/cordis.patch.yml), including `home`, `maxBackupBytes`, `pollIntervalMs` and `defaults`.
3. Open Settings → Backup and restore, choose a writable directory, save the policy and create a new backup. Confirm that its record appears and that Review restore shows current conversations and resource categories.
4. Restore only a trusted backup. Review the replacement warning and restart to apply it. Bots and active automation tasks are paused; enable them deliberately after checking the result. See the [recovery reference](../../../../packages/atlas/atlas-recovery/README.md) for exclusions and rollback behavior.
5. In a client that calls `atlasRecovery/restore`, read `restartRequired` from the response before showing a restart prompt. In the standalone bundle, finish an interrupted domain import through Review unfinished import in Settings and confirm that the notice clears.
