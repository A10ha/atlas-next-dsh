---
description: "Personal memory, reusable work, IM Bots and cost controls in the native DSH application."
kind: "package-bundle"
---

# @deepseek-ai/dsh-atlas-app

English | [中文](README.zh.md)

## Summary

Keep native conversations, tools, approvals and model settings while adding personal memory, reusable methods, quick notes, entity views, IM Bots and provider cost controls. The shipped `atlas` profile already selects this layer after the shared base and Web application. Current application recovery points include native conversations, domain records, roles and managed resources. You supply model and Bot credentials through the existing settings and credential services.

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

The Atlas desktop application uses the named `atlas` profile. Inspect its effective composition without starting an Agent:

```sh
dsh --profile atlas --dump-config
```

The profile loads `dsh-base`, `dsh-web-app` and `dsh-atlas-app` from the DSH installation. See the [profile reference](../../boot/app-boot/README.md) for storage, resolution and overrides.

### What you get

The [Atlas domains](../../atlas/README.md) own memory and reviewed methods, materials and retained historical ToolFlow data, Bot routing and takeover, provider balances, usage and budgets, and current application recovery points. Memory and Bot follow workspace sessions in the native sidebar; Quick note is a global action. Open plugin management from Agent and tools → Tools and plugins. Settings hosts memory preferences, providers and recovery. The application uses DSH branding; the optional Atlas brand package remains disabled.

The Agent roles sidebar entry opens the shared [role and resource configuration](../../atlas/atlas-agents/README.md). Edit role instructions and capabilities, review AI proposals, manage Skills and MCP, and open a native trial conversation. Chat, Bot, automation and delegation use the same preset registry. Current application recovery includes saved roles, resource preferences and managed Skill files.

Install Answer me with HTML, huashu-nuwa, huashu-design and dsh-context on demand under **Agent and tools → Tools and plugins**. Each community package belongs to the current profile and can be enabled, updated or uninstalled individually. The first three provide native Skills, and dsh-context provides context inspection. The native plugin marketplace reads a community catalog. Packages keep their own settings and auxiliary files. See the [upgrade guide](../../../docs/upgrade-guide/v0.2.2-alpha.2/atlas-external-plugins/guide.md) for the install sources.

The role picker includes the source-owned [Purge work mode](../../atlas/atlas-agents/README.md) and [isolated browser mode](../../atlas/atlas-browser/README.md). Selecting Purge explicitly raises that conversation’s permissions; `/purge off` restores the saved values. Browser mode uses a separate browser instance with native screenshot output. WorkBuddy, Univer and historical chat import are not included.

The layer disables official account integration, Session upload and product analytics. Select your provider and model in Models and providers. The Atlas layer sets no default provider or model; an explicit user choice takes precedence. Native Session persistence, tool approval, presets, settings and desktop lifecycle remain owned by DSH.

Settings offers [Usage guide](../../client/ui-atlas-guide/README.md), which separates conversation prerequisites, built-in knowledge management and optional service requirements. Each topic links to its owning page and gives a verification step; the guide does not change configuration or report live readiness.

Background memory learning starts in manual mode, with future conversation and material sources disabled. The shared Jev connection and its knowledge/tool purposes are also disabled until configured. Automatic knowledge admission and limited file review require explicit deployment thresholds; a successful connection test does not calibrate them. The [learning](../../atlas/atlas-learning/README.md), [decision](../../atlas/atlas-decision/README.md) and [file review](../../atlas/atlas-approval/README.md) packages own these policies.

The [top status instruments](../../client/ui-atlas-dashboard/README.md) show real configuration and observed activity across main pages. They do not require every optional service to be configured and make no automatic connection probes.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`cordis.patch.yml`](cordis.patch.yml) disables the account, upload, analytics and Atlas-brand rows, then inserts Atlas Host and Client packages. DSH's official-brand row retains its build-profile policy; local builds use the native DSH fallback. The patch carries deployment values for bounded memory recall, channel connections and backup document size; the owning package documents each setting. Later profile patches replace a targeted row's complete configuration, so an override must retain its other required fields.

The bundle preparation module applies pending recovery before plugins open data. The profile launcher commits after successful startup or rolls back the replacement after failure.

Atlas-managed roles use the [memory-aware compaction provider](../../atlas/atlas-memory/README.md). It excludes revocable recalled memory from auxiliary summaries while DSH owns the compaction transaction and cancellation. The [Atlas Remote assembly](../../client/ui-atlas-remotes/README.md) mounts domain clients through the authenticated Gateway in this composition. Optional LiveShare access to domain methods is owner-only.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages own the composed features and the native mechanisms they extend.

- [Atlas domain map](../../atlas/README.md) — feature ownership and package references.
- [Web application bundle](../web-app/README.md) — the native application surface.
- [Application boot](../../boot/app-boot/README.md) — profile layers and configuration overrides.
- [Atlas data recovery](../../atlas/atlas-recovery/README.md) — current application recovery and exclusions.

-----

<a id="model-experience"></a>
## Model Experience

### Composed requests

#### What the model sees

Each mounted domain owns its tools, sourced context and request changes. `cordis.patch.yml` adds no prompt text of its own; memory, workbench and channel package references describe their model-visible behavior.

#### Token effect

The patch itself adds no tokens. Enabled domain features and native tools determine each request's content and usage.

#### KV Cache effect

The bundle adds no request prefix. Its mounted packages own context replacement, preset selection and any resulting cache invalidation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The composition relies on the configuration and data policies of its mounted packages.

- Profile overrides replace complete row configurations; omitted required settings can prevent a plugin from activating.
- Model providers and real channel accounts require user-supplied credentials; their availability is outside this bundle.
- Atlas recovery includes native Sessions and managed resources. Credentials, installed plugin code and external assets require separate handling; historical Atlas domain packages are not imported.
- The shipped profile selects the local bundle; this checkout does not establish a public-registry installation path.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
