---
kind: upgrade-guide
description: "Atlas mode declarations and extension settings are replaced by managed roles and a shared resource configuration center."
---

# Atlas role and resource configuration

English | [中文](guide.zh.md)

## Change

The Atlas bundle replaces its four static preset declarations with managed roles. `standard`, `ptc`, `minimal` and `cordis` retain their native execution templates; developer and researcher roles are available for daily work. Settings opens one configuration center for role editing, AI proposals, Skills and MCP services. Native conversations, Bot connections, scheduled tasks and delegated Agents use the same preset registry. Custom overrides of the old Atlas preset rows must be removed.

`ManagedSkill` adds the required `effective` field for the winning source before enabled-state restrictions. Update catalog consumers and fixtures. Import clients can preview a package and pass its fingerprint to `importSkill`; the single-path call remains available.

## Migration

1. Remove custom Atlas overrides of `preset-standard`, `preset-ptc`, `preset-minimal` and `preset-cordis`. The Atlas bundle mounts `atlas-agents` and `ui-atlas-agents` and supplies the managed Skill directory.
2. Open Agents and tools in the sidebar. Choose or create a role, select its resources and save it. Set the desired default for future conversations; reselect a deleted role in Bot or automation configuration.
3. Open a trial conversation and inspect its available tools. Configuration changes apply to new Agents. Disabling or deleting a managed MCP service also withdraws its active resources.
4. Development Sessions may be discarded. No historical role or resource migration is required; do not remove provider credentials, project files or original external Skill directories.

Client integrations that supply `PluginManagerPageProps` directly must provide the Factory rendering and local-slot props, or render `plugins.manager`. `pluginNavigation.registerDestination(panel, open)` routes plugin links into the containing main panel; release its registration with the caller.

MCP connection forms replace JSON argument and header editors. `McpStatus` includes required `check: McpCheck | null`; direct consumers must provide it. `testServer` returns failed check metadata for credentials, connection and timeout failures. Cancellation and stale concurrent checks reject without replacing the latest result. Configuration records keep their current domain format; check results remain runtime observations.
