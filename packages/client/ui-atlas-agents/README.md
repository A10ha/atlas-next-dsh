---
description: "Configure reusable roles, review AI role drafts and manage Skill sources and MCP services."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-agents

English | [中文](README.zh.md)

## Summary

Configure a role's instructions, built-in capabilities, Skills, MCP services and delegated roles. Review AI suggestions before applying them, then save and open a native trial conversation. Manage local Skill files and test MCP handshakes without calling business tools. Configuration edits affect new Agents; existing Agents retain their selected role.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The [Atlas bundle](../../bundle/atlas-app/README.md) mounts this page with its [Host service](../../atlas/atlas-agents/README.md). The sidebar’s Agents and tools entry opens the configuration center. Roles, Skills, MCP and the native tool/plugin configuration share this page. Its tabs share the current role draft while you manage resources. In the stock DSH trial conversation, use Return to role editor in the composer toolbar, including before sending the first message. This Client plugin has no configuration fields.

Tabs stay above each page title and remain visible while its content scrolls. Secondary actions use named icons with tooltips. Configuration dialogs share body typography and field spacing. Skill and MCP names open their detail pages without duplicate View or Edit controls. Field validation stays beside the field; remote failures use the global notice, and connection checks report results in their check panel. Search roles by name or purpose and filter by enabled state. Each row opens the editor and offers a trial; its More menu contains duplication and default selection. Advanced templates expand separately. The editor groups basic information, capabilities, delegated roles and resource selections. The Skill resource mode also controls Skill loading. Configuration checks, saving and trials share a sticky action area; editing invalidates the displayed check. Default roles cannot be disabled or deleted until another role is made default; tap the default status for this rule. Empty executable and extra-directory fields provide their format guidance as placeholders.

Source-owned Purge and browser work modes show read-only settings and a trial action. Their instructions and capability selections cannot be edited, copied or made the default; they must be selected for a conversation. User-created roles with the same ID remain ordinary editable roles.

Skill management provides search and enabled/source filters, Markdown reading, source editing and direct role bindings. List descriptions show up to three lines; open a Skill to read its full document. New Skills use name, description and instruction fields; Back exits the form with draft confirmation. Existing edits retain Cancel to return to reading. Binding dialogs use the header close control. Folder and ZIP imports preview instructions and all supporting file names before confirmation; changing the source requires another preview. External sources remain read-only. Managed edits use the observed document to reject conflicts and retain supporting files. Entries identify the effective source in the global project catalog; role-local sources can override it. For overlapping names, enabled state and role bindings apply to the Skill name. Roles following all Skills keep that policy, while explicit bindings update individual role revisions.

Add an MCP service, then choose a local program or remote HTTP connection in the form. Configure argument rows, environment variables, remote addresses, Bearer tokens and header rows as needed. Values can be ordinary text, sensitive drafts or credential references. Save and check performs a real handshake and tool discovery; the result records time, duration and discovered tools separately from running Agent connections. The list supports search, status filters, checking, enable/disable, editing, duplication and deletion. Import services groups pasted JSON/JSONC/TOML and explicit local-client discovery; each result opens the same connection form. Reopening clears scan summaries and retains pasted drafts. Discover searches the official registry and opens disabled drafts for review. Pagination retains the selected connection. External placeholders stay visible and block saving only in the active connection and authentication fields.

The local Skill import dialog retains the entered path and reviewed package while the role catalog reloads.

Skill Discover searches public catalogs, shows source availability and reviews the full downloaded package before importing. Result summaries identify the successful query; unavailable sources have their own errors without an empty-results message. Closing or returning from a preview releases its temporary package, including a download that completes after closure. Skill options groups source folders and Recently deleted, where managed packages can be restored without overwriting current names. Successful restoration refreshes the deleted list. Download and catalog reads can be cancelled. The [Host service](../../atlas/atlas-agents/README.md) owns source, caching and import guarantees.

The [conversation composer](../ui-conversation/README.md#shell-and-standard-props) requests follow-up text from the Atlas Host using the current Session and turn. Switching Sessions or starting another turn discards late results. On stock DSH `0.2.2-rc.5`, the standalone bundle offers buttons in the composer dock, and Tab and Escape work when the empty composer has focus.

The AI model selector uses the native model catalog. Applying the complete proposal or only its instructions updates the same manual editor; generation never saves a role. MCP credentials use password input or credential references. External Skill files are read-only; imported copies and newly created Skills are editable.

In Automation tasks, the editor offers a role selector when the task will create a session. The form saves that preset with the native delivery target. The independent Atlas bundle on DSH `0.2.2-rc.5` lists available native presets alongside Atlas roles.

-----

<a id="model-experience"></a>
## Model Experience

### Role configuration

#### What the model sees

Saved role instructions, allowed tool schemas and selected Skill/MCP content enter native requests and Session logs. `atlas-role-generation` sends the description and available resource names through a separate tool-free Agent and returns a proposal.

#### Token effect

Generation makes one model request. Role instructions, selected schemas and loaded resource content consume request tokens according to the selected native plugins.

#### KV Cache effect

Changing a role's instructions or selected capabilities changes the prefix of subsequent Agents. Existing Agents retain their native preset generation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Resource readiness describes configuration availability.

- MCP connection tests verify handshake and tool discovery, not business results.
- No historical configuration migration or backup is provided for these development domains.
- External Skill files are never edited in place; import a copy to manage them.

<a id="dev-note"></a>
### Dev Note

None.
