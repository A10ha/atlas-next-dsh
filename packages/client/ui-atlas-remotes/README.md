---
description: "Mount Atlas domain Remote clients in an Atlas composition."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-remotes

English | [中文](README.zh.md)

## Summary

Atlas pages use the authenticated DSH connection to read and update Atlas domain state. This plugin supplies the typed Remote clients for Atlas pages and releases them when its Client instance unloads.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known limitations](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The [Atlas bundle](../../bundle/atlas-app/README.md) mounts this package alongside the domain Host and Client plugins. It has no configuration fields. Each page keeps its own user actions and reads only the Remote services it injects.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [Client entry](src/client/index.ts) mounts the generated Remote descriptors through the DSH Gateway Client. Each registration belongs to the Cordis fiber of this plugin. Domain Host services own RPC validation, access control and operations.

</details>

<a id="model-experience"></a>
## Model Experience

### Remote registration

#### What the model sees

The Client gains Atlas methods on `ctx.remote`. Model-visible behavior remains with the individual domain plugins.

#### Token effect

Loading the Remote clients consumes no model tokens.

#### KV Cache effect

Loading the Remote clients leaves model request prefixes unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Each Remote call requires the Atlas Host service that owns its endpoint.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
