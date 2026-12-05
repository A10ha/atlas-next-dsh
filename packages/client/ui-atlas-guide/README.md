---
description: "Find the configuration and verification steps for each Atlas capability."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-guide

English | [中文](README.zh.md)

## Summary

Open Usage guide from Settings to find the setup requirements for conversations, memory and optional services. Follow a topic to its existing configuration page and verify its actual result. The guide distinguishes chat prerequisites, built-in data management and optional connections; reading it does not configure or activate a service.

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

The Atlas bundle mounts this plugin with native locale, layout and settings services. It has no configuration fields. Settings → Usage guide presents the content inside the existing shell. The sidebar has no guide action. English and Chinese text follow the selected application language.

Start with a model connection and workspace, then inspect the topic matching the capability you want. Topics include manual knowledge management, semantic preparation, learning, methods, Jev decisions, roles and resources, Bots, automation, usage and recovery. Each topic provides requirements, a verification step and a button to its existing page. Leaving Settings for a feature closes the settings dialog before navigation.

The standalone bundle on DSH describes Jev knowledge and file review and how to transfer data with Atlas backup. Links open native main panels. For a settings page, the guide names the section to open from the account menu.

The guide describes requirements rather than querying readiness. It does not read credentials, save configuration, enable permissions, test connections, start preparation or make model requests. Actual availability and errors remain owned by the feature page. The guide scrolls inside the native settings shell and fits 390px viewports.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[index.ts](src/client/index.ts) contributes the settings page and icon through existing slots. [Guide.tsx](src/client/Guide.tsx) presents the steps and native disclosures; [topics.ts](src/client/topics.ts) limits navigation to existing destinations. Locale dictionaries own all product copy. Registrations and dictionaries leave with the plugin fiber. This plugin declares no service, durable state or Remote interface.

Topic disclosures use the shared [keyboard focus rules](../../../docs/web-styling.md), including the application’s pointer-input ring suppression.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The feature owners define configuration details and availability.

- [Atlas composition](../../bundle/atlas-app/README.md) — the shipped application profile.
- [Memory](../../atlas/atlas-memory/README.md) — knowledge and semantic preparation.
- [Learning](../../atlas/atlas-learning/README.md) — future-source permissions and admission.
- [Decisions](../../atlas/atlas-decision/README.md) — the independent Jev service.
- [Roles and resources](../../atlas/atlas-agents/README.md) — Skills and MCP.

-----

<a id="model-experience"></a>
## Model Experience

### Guide navigation

#### What the model sees

The guide contributes no model input. Its buttons emit `settings/open` or select a page through `layout.selectPanel`; neither starts the destination's operations.

#### Token effect

Zero; reading requirements and navigating pages make no model request.

#### KV Cache effect

None; the guide neither assembles a provider request nor changes its prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The guide relies on the Atlas composition's existing destinations.

- Requirements are documentation, not a live readiness assessment. Connection tests and real operations must be performed in their owning pages.
- A custom composition that removes a destination must also remove or adapt its guide topic. Languages without a guide dictionary use the locale service's English fallback.

<a id="dev-note"></a>
### Dev Note

None.
