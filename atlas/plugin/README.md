# Atlas-Next for DeepSeek Harness

English | [中文](README.zh.md)

Use the Atlas Memory library, reusable practices, materials and quick notes, Agent roles, Skills, MCP and Bots in an existing DeepSeek Harness profile. The bundle also offers automation role selection, chat history search, model status, usage statistics and portable Atlas backups. [Chinese quick start](PUBLIC.md) · [GitHub Releases](https://github.com/A10ha/atlas-next-dsh/releases)

## Build and install

From the Atlas-Next checkout, run `pnpm run build:artifacts` and then `node atlas/plugin/build.mjs`. Install the resulting tarball with `dsh plugin --profile web add <tarball>`. The default tarball declares DSH `0.2.2-rc.5` and contains prebuilt code.

For DSH `0.2.3-alpha.3`, use `node atlas/plugin/build.mjs --probe-dsh 0.2.3-alpha.3` to build the `.dsh23` tarball. It pins dependencies to that host version.

The default build uses the npm release tag `alpha`. The `.dsh23` build uses `alpha-dsh23`. Download the tarball matching your host from GitHub Releases.

On DSH `0.2.3-alpha.3`, Atlas inherits the stock workspace's configured recent-view retention limit by default. Atlas can have its own override, and the stock workspace uses its own preference after uninstalling Atlas.

Enable the official Custom plugin indexes bundle in the desktop profile to add and browse indexes in Agents and tools → Tools and plugins → Discover. The separate Quick note window on Intel macOS requires the desktop window bridge. Build the Atlas workspace artifacts, run `node atlas/plugin/prepare-stock-desktop.mjs <DSH_SOURCE>` on a separate DSH `0.2.2-rc.5` source tree, then use that tree's desktop packaging command. The patched host also keeps its boot page visible while checking first-run settings.

## TypeScript integration

The package includes declarations for its host entry points. For example, use `import type { MemoryEntry } from '@atlas-next/dsh-atlas/memory'`. Import the `AtlasClientRemotes` type from `@atlas-next/dsh-atlas/client` to check remote requests and return values. The DSH Web loader starts the browser module.

<a id="use-and-remove"></a>
## Use and remove

With DSH LiveShare, viewers can read native conversations they have access to. Quick note, Memory library, and other private Atlas surfaces load only on the owner's page.

Open Quick note from the sidebar footer. Open Memory library to create and revise facts, view materials, or save a selected original sentence as memory. Open Settings from the account menu and select Memory preferences to manage recall and permit background learning from new conversations or materials. Use the learning actions below a completed answer to organize it explicitly.

For a saved answer, expand Original answer in the material details and choose Open source conversation. Atlas loads the original answer in Chat and briefly highlights it. If the original cannot be opened, the saved copy is still available in the material.

In the memory details, choose View source and then Open source message to jump to the exact message in Chat. The same action is available for saved conversation references in past revisions, pending reviews and entity evidence. If the original chat or message is unavailable, the saved excerpt remains readable.

Select an Atlas preset in a new chat for automatic recall and the `atlas_memory` tool. Atlas Standard, Atlas PTC, Atlas Minimal and Atlas Creator track the corresponding published presets and use the Atlas summarizer to keep withdrawable memory out of summaries.

Semantic recall is off by default. Configure an embedding endpoint and model in Settings → Models → Memory embeddings. Saving an enabled connection sends a fixed test sample. In Memory preferences, expand Search maintenance and semantic preparation, choose a scope, and select Prepare this scope to send eligible memories to the configured endpoint. Once vectors are available, recall can send a search query to the same endpoint. Stopping and restarting retain the completed vectors. Start preparation explicitly to continue after a restart.

After two completed exchanges, the current model can suggest a follow-up below an empty composer. With the composer focused, press Tab to fill an editable draft or Escape to dismiss the suggestion for that turn. The suggestion also offers buttons for both actions. The extra model request uses recent text from the current conversation and has its own usage record.

Configure Jev decisions under Models. A connection test sends a fixed synthetic sample. Background learning starts in manual mode. Automatic admission requires a separate deployment threshold and an enabled knowledge review connection. The bundle uses the native tool approval flow.

In an Atlas conversation, open **Additional tool review** in the session header to select the `write` and `edit` file operations and choose an observation or automatic mode. File review sends the latest human request, exact tool arguments and verified workspace target to the configured Jev endpoint. Automatic mode requires explicit tool-purpose permission and deployment thresholds in `atlas-approval.config.thresholds`. The selection applies to the current session and resets after restart. Native approvals and sandbox restrictions still apply.

Open Agents and tools to edit Atlas presets, manage local Skill documents, configure MCP services, or open the native Plugins panel. The native default preset remains selected at installation. Atlas roles can use all Skills, selected Skills, or turn off the Skill tool. Disabling a Skill in the manager removes it from the native Skill catalog and loader for every role until it is enabled again. The bundle extends the native Skill registry and reuses installed providers. A profile override that enables the original Skill registry offers all or no Skills per Atlas role. Atomic replacement of a role in the preset registry requires an additional DSH interface.

The Workspace search button and the existing search shortcut open Atlas chat history search. Choose **Find conversation names** in the dialog to use the native name filter. Open the native plugin manager from **Agents and tools → Tools and plugins**. Removing Atlas restores the native sidebar entries.

Use Create with AI to generate and review a draft. Apply the draft, edit it and choose Save and try to open a native conversation with the saved role. Use Return to role editor in the composer toolbar to resume editing, including before you send the first message.

For Atlas roles, MCP selection controls tool declarations, server instructions, resource discovery and calls. All services means all enabled Atlas-managed connections. The Browser preset also has its isolated browser connection. DSH Standard continues to use the MCP servers configured in its profile. Atlas roles require the bundle's tool and MCP resource registries. The role check reports when a profile override disables either registry.

In Automation tasks, choose Create manually and select an Atlas role or another available DSH preset under Agent role. Default role follows the DSH default. The selection applies when the task creates a session. A task delivering to an existing session uses that session's role. The bundle supplies the task editor and uses DSH to store and deliver the tasks. A profile that explicitly enables the original `ui-schedule` entry at startup uses the native editor.

Open Bot from the sidebar to configure Weixin, QQ Gateway, QQ Webhook, WeCom, or an ABP adapter. Choose a workspace, model, and permission preset. New connections start stopped. Credentials go through the native credential store, while replies and delivery receipts appear in Bot. Open the conversation from Bot to read or take over the native Session. After a graceful restart, the next manual message in the same conversation processes pending Bot input if the binding is still under manual control.

Bot conversations are listed in Bot and chat history search. The ordinary workspace tree and flat session list omit known Bot conversations. The original workspace membership and Session remain available. A profile that explicitly enables the original workspace plugin uses its native sidebar membership.

Inbound Bot text and images appear directly in the native conversation. A Bot label identifies ordinary inbound message rows. The Session log retains the original Bot source.

Open Search chat history from the sidebar, a conversation header, or the Bot conversation list. Choose Bot conversations to search across Bots. Matching results identify their Bot origin. Filter by message type, sender, time, and scope. Select a result to load its native conversation history, scroll to the exact message, and highlight it briefly. Search uses a local derived SQLite cache and sends no model requests.

With Show coding view enabled, open Atlas Trajectory from the conversation views to inspect recorded commands and their results alongside the session's requests and compactions. The native Trajectory view also remains available.

Select the Browser preset in a new conversation to use isolated Chromium. Before first use, run `pnpm dlx playwright@1.63.0-alpha-2026-08-31 install chromium` under the same system account as DSH to install the Chromium version bundled `@playwright/mcp@0.0.80` expects. For a custom browser cache, set the same `PLAYWRIGHT_BROWSERS_PATH` when installing Chromium and starting DSH. You can also set `atlas-browser.config.executablePath` to an existing Chromium executable.

Before the first turn, changing the preset updates the browser tools in the next request and releases the previous connection when leaving Browser. After a turn starts, create a new conversation to use another preset. Restarting opens a fresh browser. The bundle contributes its tools under `atlas-playwright-mcp`. To disable the mode, set `browserMode: false` in the `atlas-agents` configuration.

Select Purge before the first turn or run `/purge on` in an idle conversation to give the owner's direct foreground file changes and shell calls temporary full filesystem access. Background jobs, delegated agents and shared viewers use the native session policy. Run `/purge status` to check the mode and `/purge off` to return to the native policy. Cancellation, restart and plugin removal also end temporary access. Old Purge logs can be archived from the Atlas application.

Open Settings → Atlas backup to save, download, verify, or import a local archive of memory, methods, workbench records and note images, Atlas roles, managed Skills, MCP connection settings, Bot records, and Atlas usage records. Only the profile owner can access these operations. Automatic backups are opt-in. To move an archive to another DSH installation, open Import from file and confirm the preview. The importer checks all targets and saves a safety backup before writing the domains. Import into a clean DSH home when existing Atlas data conflicts. An interrupted import retains the original archive and offers Review unfinished import to continue it. Imported Bots stay stopped. Native conversations, credentials and global settings remain in the destination home. Full application restore requires the Atlas host startup transaction.

Role import preserves IDs, revisions and resource references. A role can replace the matching untouched Atlas starter role in the destination. Any different edited role with the same ID blocks the import. The destination supplies the default preset and external Skill sources. Older archives with no role data leave the destination role catalog intact.

To migrate from the Atlas application, open Settings → Backup and restore → Export plugin data, then choose Import from file on the target DSH profile's Atlas backup page. The portable archive carries source references and excerpts with the memory records. Source conversations stay in the Atlas application. Use the application backup for full application recovery.

Managed Skills travel with their documents, related files, enabled state and executable bits on POSIX. A different managed copy or a global external Skill with the same name blocks the import before domain data is written. Import checks the files and registers the Skill without running its scripts. Archives that include managed Skills require a version that supports the Skill archive.

Managed MCP backups preserve connection IDs, revisions, active transport settings and credential references. The archive excludes credential values stored in DSH and removes embedded HTTP username, password, fragment and commonly named authentication query parameters. Ordinary command arguments, environment values and headers are included as configured. Store sensitive values in credential fields. Imported connections start disabled and use destination credentials after you review and enable them. A conflicting destination connection blocks the import.

Open Settings → Usage statistics for native Session token counts, separate background learning usage, and reference prices. Expand Remote account balance on the same page to configure a provider query and refresh it manually. The model indicator checks official DeepSeek API connectivity or the selected model in other provider directories. Actual conversation requests provide a separate result. Usage guide lists configuration steps for installed features.

Atlas stores its data and preferences in the selected DSH home. Run `dsh plugin --profile web remove @atlas-next/dsh-atlas` to remove the plugin. Reinstall in the same home to access existing data.

## License

MIT. See the included `LICENSE`.
