---
description: "Configure reusable roles, review AI role drafts and manage Skill sources and MCP services."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-agents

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

Portable role backups retain revisions and references to Skills, MCP servers and delegated roles. Export from the Atlas application adds the `atlas-role-` prefix to its starter IDs and their delegation references. Custom role IDs are copied unchanged. Import accepts an identical role or a higher revision of a pristine starter role. It rejects a conflicting native preset or a different role the destination owner has edited. The destination keeps its default preset and resource configuration.

Portable Skill backups include managed packages and their enabled state. Import validates each document with the native Skill provider and checks for same-name conflicts before publishing the files. External source directories and deleted Skills stay in their original environment.

Portable MCP backups retain the saved ID, revision, selected transport and credential references. New connections are restored disabled. The destination owns credential values and can review the saved configuration before enabling it. Conflicting IDs or namespaces block import, and identical existing definitions retain their current state.

The [Atlas bundle](../../bundle/atlas-app/README.md) mounts this plugin and supplies an instance-local managed Skill directory. The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-atlas-agents) owns the deployment fields, including operation timeouts and import limits. Configuration is stored in the current `atlas_roles` and `atlas_resources` domains. Revision checks reject stale role and MCP edits. Starting an Agent rejects explicitly selected Skills or MCP definitions that are missing or disabled, across trial, chat and scheduled entry points.

Skills use the existing filesystem provider and parser. Global disabling and per-role selection apply to discovery and loading. Import accepts a local folder or ZIP, preserves supporting assets and rejects links and escaping paths. It creates a managed copy without changing the source. MCP accepts stdio and Streamable HTTP definitions, stores secrets through credentials and connects within each Agent's scope. Disabling or deleting a service withdraws its active resources and instructions. Edited connections take effect in new Agents.

On the independent bundle, changing a blank Session's preset releases stale role resources and prepares the selected role before the next native tool snapshot. The browser selection adapter also releases the previous role's restrictions before committing a switch to a native preset.

Atlas presets and managed roles read the shipped DSH templates with the host's Cordis YAML parser. Both use the same template reader for the Atlas compaction provider and reviewed file tools.

The source-owned Browser assistant and Purge work mode appear beside saved roles without replacing their defaults or records. An occupied mode ID keeps the existing role and reports the collision. Source modes are read-only; copying role fields does not inherit their runtime behavior. The mounted Browser assistant can use the native `playwright-mcp` provider's tools and resources independently of managed MCP selection. A user role with the same ID or a missing mode owner receives no such access. Other MCP providers retain role selection and per-Agent ownership checks.

Purge is an explicit current-session choice with full file access and additional execution instructions. Its owner must be composed; preset activation also requires its source binding. Selecting the mode in a new conversation activates it; `/purge on`, `/purge off` and `/purge status` remain user commands after the native preset locks. Switching requires an idle conversation. Exit restores the exact previous sandbox and approval settings and removes the additional instructions. Active state and restoration values are recorded in the Session. Cancellation starts no retry; unloading cancels and drains active work before restoration. A failed restoration keeps the active record and reports failure. Purge cannot become the default role and never patches the installed host or changes other sessions.

`previewSkillImport` stages and validates a complete package without publishing it. Its fingerprint covers relative file paths, executable bits and file bytes; passing it to `importSkill` rejects a changed source. Existing managed names are never overwritten. Skill management lists managed candidates and globally discovered external Skills, whose bodies remain read-only. It compares candidates with unrestricted global project summaries to distinguish disabled and overridden sources. Role-local sources can override these global winners. Actual loading preserves native priority and enforces global and role restrictions.

MCP import accepts JSON/JSONC and Codex TOML. Explicit scanning reads known client files and the current project, returns summaries without configuration values, and verifies the source fingerprint before review. Duplicate detection compares names or complete public connection fields, including working directories and environment/header values; it does not resolve credential references. Import never changes the original file or starts a connection. Public discovery uses the official MCP registry and the ClawHub/Anthropic Skill catalogs. Results identify each source and its cache, failure or rate-limit state. The `discovery` configuration controls endpoints, scanning scope and resource bounds; requests carry no ambient credentials.

Market Skill previews download a fixed version or commit into private temporary storage, validate the full package with the native importer, and expire automatically. Confirmation publishes those exact bytes without another download or overwriting an existing name. Closing a preview or disposing the service clears temporary files. Managed Skill deletion moves the complete package into `.trash` beneath the managed directory; Recently deleted restores it after validation and refuses same-name overwrites. Original external sources remain untouched.

At startup Atlas checks enabled saved MCP services in the background. Each check negotiates the protocol, discovers tools and releases its connection. `testServer` also supports manual retries and returns the checked configuration revision, completion time, duration and tools. Missing credentials, connection failure and timeout have distinct results. Cancellation preserves the previous check. A changed or deleted configuration or a superseding check rejects the late result with a conflict. Agent connections retain their own status.

`activitySummary()` counts enabled MCP services across current Agent handles and reports connection, probe and stale-observation counts independently. Each enabled service also carries its display name, current observation, last valid check time and a classified failure reason. `atlas-resources/status-changed` notifies observers without connecting a service.

For a [composer suggestion](../../client/ui-conversation/README.md#shell-and-standard-props), `atlasSuggestions.generate` uses the conversation’s model and up to three recent completed user/assistant exchanges. Each message excerpt is bounded. A separate Agent with no tools generates one line; its request and usage are recorded separately from the chat. An absent or unusable result leaves the draft alone.

-----

<a id="model-experience"></a>
## Model Experience

### Role configuration

#### What the model sees

Saved role instructions, allowed tool schemas and selected Skill/MCP content enter native requests and Session logs. `atlas-role-generation` sends the description and available resource names through a separate tool-free Agent hidden from the workspace list and returns a complete, validated standard or PTC proposal. MCP references use internal IDs; a unique server display name is converted to its ID, while ambiguous names are rejected. Advanced templates remain manual choices; invalid output leaves the editor draft unchanged. An active Purge session receives additional runtime instructions through the native context snapshot. Its permission changes and mode restoration values are durable events; its user commands do not call a model or install a model-facing mode-switch tool.

#### Token effect

Generating a role draft or a follow-up suggestion makes a separate model request. Role instructions, selected schemas and loaded resource content consume request tokens according to the selected native plugins.

#### KV Cache effect

Changing a role's instructions or selected capabilities changes the prefix of subsequent Agents. Existing Agents retain their native preset generation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Resource readiness describes configuration availability.

- MCP connection tests verify handshake and tool discovery, not business results.
- Registry drafts support npm/stdio and Streamable HTTP. Other distributions remain accessible through their source links. External input and environment placeholders require explicit values before saving.
- Skill markets expose returned pages, not a complete index. ClawHub JSON download handoffs require source review and local folder/ZIP import; the importer does not execute a handoff.
- No historical configuration migration or backup is provided for these development domains.
- External Skill files are never edited in place; import a copy to manage them.

<a id="dev-note"></a>
### Dev Note

None.
