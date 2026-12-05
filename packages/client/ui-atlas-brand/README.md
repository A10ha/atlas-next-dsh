---
description: "Atlas Next name and copper memory-seed mark in the native DSH client."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-brand

English | [中文](README.zh.md)

## Summary

This optional plugin displays the Atlas Next name and copper memory-seed mark in the native sidebar and empty-conversation hero. The Atlas profile keeps it disabled and uses DSH branding while feature development continues. This package changes presentation without changing conversations or model requests.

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

The [Atlas bundle](../../bundle/atlas-app/README.md) retains this plugin as a disabled row. Its [design archive](../../../atlas/branding/README.md) contains the selected 02E artwork and source snapshots. A custom composition can mount it alongside the native Client locale, renderer and sidebar packages. It has no configuration fields.

The mark follows the host's requested size and keeps its copper colors in both themes. Changing the Client language uses the existing locale service; the product name remains Atlas Next.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser [entry](src/client/index.ts) registers the `atlas.brand` dictionaries and contributes occupants to the sidebar mark, sidebar name and conversation hero mark slots. The [components](src/client/Brand.tsx) render the packaged PNG and localized product name. The client asset loader serves the image through the package's `./assets/*` export. Cordis effects and slot registrations own cleanup, so unloading withdraws the contributions and dictionaries. The Node entry provides no Host behavior.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages describe the native presentation and the composition that selects this identity.

- [Sidebar](../ui-sidebar/README.md) — brand slot declarations and fallbacks.
- [Conversation](../ui-conversation/README.md) — conversation presentation and hero branding.
- [Atlas application bundle](../../bundle/atlas-app/README.md) — the product's selected plugins.

-----

<a id="model-experience"></a>
## Model Experience

### Product identity

#### What the model sees

The `atlas.brand` text is browser presentation. It contributes no tools, user messages or system instructions to a model request.

#### Token effect

Rendering the mark and name adds no model tokens and starts no provider calls.

#### KV Cache effect

Brand rendering and language changes do not alter provider request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Brand presentation has separate Client and desktop owners.

- The retained 02E mark uses a transparent 1024×1024 PNG master. [Desktop](../../../apps/desktop/README.md) currently uses DSH application icons, window titles and operating-system metadata; this plugin does not replace them.
- Alternative identity requires another plugin occupying the relevant slots; this package has no runtime artwork selector.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
