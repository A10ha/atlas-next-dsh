---
description: "Preserve pending Bot input in the same Session across graceful stock DSH shutdown."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-atlas-takeover-inbox

English | [中文](README.zh.md)

## Summary

The standalone Atlas bundle parks pending input for Bot conversations under manual control during graceful shutdown. When DSH resumes an Agent for the same Session, those messages return to the native inbox.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Install the standalone Atlas bundle and use the Bot's takeover action. After restarting DSH, send a message from the same conversation to handle its pending input. [Atlas bundle](../../../atlas/plugin/README.md)

<a id="model-experience"></a>
## Model Experience

Indirectly, through the native inbox, which delivers the restored messages when the owner starts a turn in the same Session.

#### KV Cache effect

Restored messages extend the request as ordinary inbox input. The adapter adds no prompt text and makes no model request during recovery.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The adapter uses experimental Session plugin records. Stock DSH can read the Session without Atlas.

- Restoring pending input requires a clean shutdown and a matching Bot binding in manual control.

<a id="dev-note"></a>
### Dev Note

The checkpoint records message identities from the next-turn inbox. The projection retains those native messages in original order. Restoring the inbox consumes the checkpoint; an inherited record cannot restore input into a different Session. [Acceptance script](../../../atlas/plugin/verify-channels.mjs)
