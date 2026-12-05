---
description: "Choose an isolated browser work mode in Atlas without exposing personal browser sessions."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-browser

English | [中文](README.zh.md)

## Summary

Choose the browser preset to inspect pages and operate a separate Chromium through native Playwright tools. Ordinary conversations and background tasks start no browser connection. Browser sessions retain their own state across turns. Leaving the mode closes its connection; selecting it again starts fresh. Screenshots and page results use native conversation presentation and attachments.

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

Mount this plugin alongside Atlas roles in an application that supplies the native Agent preset registry, Agents, tools, system prompts and working directories. Select the built-in `browser` mode in the existing selector. Eligibility requires its actual mounted preset and the Atlas role owner's built-in source check; a Session header or a user role with the same id grants no access.

```yaml
- name: '@deepseek-ai/dsh-browser-use'
- name: '@deepseek-ai/dsh-atlas-browser'
  config:
    headless: true
```

| Field | Default | Meaning |
| --- | --- | --- |
| `headless` | `true` | Hide the isolated Chromium window |
| `executablePath` | upstream discovery | Optional Chromium executable |
| `toolCallTimeoutMs` | MCP client default | Optional per-call timeout in milliseconds |

Choose the browser preset before the first turn. Native preset selection permits changes only while the Session is blank. After a turn starts, use a new browser Session for another mode. Disposing a Session or unloading the plugin waits for its server to close; resume creates new browser state. The plugin provides no personal-browser attachment option.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The [entry](src/index.ts) reads the native registry's composed preset and passes that choice to the existing Playwright launcher. The shared runtime owns separate MCP clients, operation queues, cancellation and awaited cleanup. No second browser service, tab registry, permission hook or conversation log is introduced.

The standalone bundle can pass the host's MCP mounting and scoped tool discovery to this entry. Its host adapter awaits browser preparation before the native preset selection commits.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Preset registry](../../preset/agent-preset-registry/README.md) — selection and retained compositions.
- [Playwright provider](../../experimental/browser-use-playwright-mcp/README.md) — Chromium discovery and upstream tools.
- [Browser runtime](../../experimental/browser-use-runtime/README.md) — per-Session ownership and cleanup.

-----

<a id="model-experience"></a>
## Model Experience

### Browser tools and screenshots

#### What the model sees

Only an eligible browser Session receives the native `mcp__playwright-mcp__*` tools and server instructions. Calls and results use the native tool pipeline; screenshots require native attachment storage and an image-capable model. Non-browser Sessions cannot use another Session's connection, including inherited resource requests.

#### Token effect

Selected Sessions add the upstream tool catalog and browser results. Ordinary and background Sessions add no browser tool definitions or instructions.

#### KV Cache effect

The selected preset changes the admitted tool catalog through native preset selection. Reusing an unchanged connection preserves its catalog; tool results append normally.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

This mode retains the native experimental provider's limits.

- Chromium must be available to the host. Startup failure is reported through native Session activation.
- Browser state, cookies and pages are volatile; conversation resume does not restore them.
- Cancellation cannot undo a navigation, click or submission already delivered to a website.
- Observation uses native tool results and screenshots. This package adds no live screencast or remote personal-browser access.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
