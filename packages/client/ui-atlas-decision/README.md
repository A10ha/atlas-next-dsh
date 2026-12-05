---
description: "Configure a shared Jev connection and explicit, limited session tool review."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-decision

English | [中文](README.zh.md)

## Summary

Configure a shared Jev connection in Models and providers. Allow knowledge and tool review separately, and test a saved connection with a fixed sample. Choose additional tool review for one session without changing its native permission preset. Automatic review requires deployment-calibrated thresholds and remains limited to supported workspace file calls.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Open Settings → Models and providers → Jev decisions. The collapsed card shows the saved model ID and connection status. Its information control explains connection uses and test limits. Configure the endpoint, model ID and a native credential reference or environment-variable name. The official service uses `jev-X.Y.Z`; a loopback Ollama service may use `http://localhost:11434/v1/systemone` with `tev1:0.8b` and leave the credential reference empty. Existing provider references can be reused; this card neither reads nor accepts secret values. Connection enablement and knowledge/tool uses are separate choices. Saving configuration sends no decision request. The explicit connection test sends a fixed sample, checks protocol compatibility and does not enable either use or calibrate approval thresholds. Drafts survive collapse and failed saves; a revision change requires explicitly discarding the draft before using the latest settings.

Open Additional tool review from the current session's native permission menu. Off adds no review; Observe only records a decision while retaining native handling. Automatic requires a configured tool connection and explicitly calibrated deployment thresholds. The submenu shows write/edit choices before the review modes. Check the tools, then select a mode. An unavailable Automatic entry names whether the tool connection or calibrated thresholds are missing. Each choice saves immediately and is checked only after Host confirmation. Off retains inactive tool selections; unchecking the last tool turns review off. Only native confined workspace file calls are covered; Shell, PTC and other tools retain native handling. This selection does not switch to Full access or override native permissions, sandbox rules or manual refusals. The selection belongs to the current process and session, is not restored after a restart and is not inherited by sub-sessions. A passed review does not establish that a file operation executed.

Read failures retain observed content and disable changes until retry. Refresh appears once: in the open form when available, otherwise beside the read failure. Unknown save outcomes trigger a status read rather than replaying a command. Invalid connection fields retain the draft and show a localized field error. After discarding an invalid draft, Save can reconfirm the current settings if a previous save revoked their use. Unconfirmed connection changes retain their draft; review checkmarks follow the returned status. Operation feedback remains visible after the menu or panel closes. Review configuration saves show a short Toast; their command parameters and results are available in Trajectory rather than Chat, including historical configuration records.

The client plugin mounts in a Cordis composition alongside native Models, permissions and layout UI. It has no independent configuration fields; the [decision service](../../atlas/atlas-decision/README.md) owns connection settings and the [approval service](../../atlas/atlas-approval/README.md) owns session policy.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Models footer receives a shared connection card with the same status badge, help control, disclosure button and field grid as memory embeddings. The permission picker receives a submenu with mode and tool groups; a global Toast reports its session-bound operation. The connection controller retains drafts. Review choices use the native command writer and authoritative readback, without a modal or save form. Controllers ignore disposed responses. No polling or Session-log scan is used. Connection tests cancel only their own request identity. See [the controllers](src/client/controller.ts) and [slot assembly](src/client/index.ts). Cancelled tests read back shared facts without a success or failure Toast. Cancellation replies remain bound to their original test identity.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Connection and session review

#### What the model sees

Opening settings, editing drafts and reading status send no model request. `atlasDecision.testConnection()` sends only the service-owned fixed sample. Enabling a use permits its consumer to submit authorized review data; the owning [decision](../../atlas/atlas-decision/README.md) and [approval](../../atlas/atlas-approval/README.md) services define that data and audit.

#### Token effect

Configuration reads and saves consume no model tokens. Explicit protocol tests and consumer decisions use the dedicated Jev connection; they do not replace the conversation model.

#### KV Cache effect

The UI does not rewrite conversation history. The owning services define audit events and their effect on the Session request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- A successful protocol test is not an accuracy evaluation. Deployment calibration remains outside this UI.
- The card manages credential references only; credentials are configured through native facilities or the environment.
- Session review status is read on submenu open, selection, reconnect and retry. No live execution result is inferred from a review observation.

<a id="dev-note"></a>
### Dev Note

None.
