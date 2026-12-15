---
description: "Extract reviewed knowledge from newly authorized owner conversations and notes."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-learning

English | [中文](README.zh.md)

## Summary

Turn newly authorized owner messages and notes into source-backed knowledge proposals. Review mode leaves every proposal for the owner; automatic mode additionally requires a configured Jev knowledge connection and an explicitly calibrated admission threshold. Learning defaults to manual, with conversation and material permission controlled separately.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Explicit answer feedback uses the configured learning model even in manual mode. A like authorizes extraction from the selected answer and a separate review of the owner’s evidence. An unavailable review leaves candidates for inspection. Every write checks the current rating, policy and evidence.

The Atlas bundle composes this plugin with native Agents, sessions, persistence, default model selection, Atlas memory, notes and decisions. Select learning mode and future-source permission in memory settings. Saving permission does not scan historical conversations or existing notes. Temporary conversations cannot read or teach memory; their private prefix remains excluded after temporary mode ends. A note must be saved after material permission begins before it can be captured.

Each batch freezes authorized sources, versions, scope and policy. The Host removes excerpts explicitly limited to one occasion before extraction. When no excerpts remain, the batch completes without a model request. The Host counts skipped excerpts in batch history and rule previews. The independent tool-free Agent selects short source keys and span positions. The Host restores exact source identities and uses the original wording for plain new facts and profiles. An entity suggestion with an unsupported name or alias is omitted while its supported knowledge remains reviewable. A misclassified fact becomes a method candidate when the original provides a recurring situation, ordered steps and a check.

With the built-in rule and no related records to reconcile, clearly stated standing arrangements, owner preferences and complete repeatable procedures can survive invalid or empty model output. The Host retains their exact wording as candidates for human review. Preview distinguishes these retained excerpts from model proposals. Custom guidance and revisions to related records continue through model extraction and source checks.

When the sentence immediately after ordered steps supplies their check, the two sentences stay together as one exact citation. Each sentence must pass the one-off screen.

Related knowledge is retrieved across the eligible library before freezing, with exact observed versions checked again at commit. Extraction produces separate summary titles and typed entities with exact source quotes; the Host assigns suggestion keys. Review selects creation or a unique exact-name, same-type entity in the same scope by default; the owner can cancel or adjust each selection. A proposal containing entity suggestions always remains for human review; acceptance commits knowledge and the chosen references atomically.

Automatic admission accepts only low-impact supported facts in the authorized scope. Conflicts, profiles, identity changes, broad instructions, uncertain answers and unavailable audits remain for human review. Without an explicit `minimumProbability`, automatic mode still produces pending proposals. Jev probabilities require deployment-specific calibration; this package supplies no default accuracy claim.

| Configuration | Default | Meaning |
| --- | --- | --- |
| `delayMs` | `2000` | Debounce queued batches. |
| `maxQueuedBatches` | `64` | Process-local queue capacity; overflow remains paused. |
| `maxInputChars` | `48000` | Complete extraction input limit; oversized input is refused. |
| `maxOutputChars` | `24000` | Complete extraction response limit. |
| `maxProposals` | `8` | Maximum proposals in one response. |
| `timeoutMs` | `120000` | Extraction cancellation deadline. |
| `minimumProbability` | Unset | Calibrated probability greater than zero and at most one. |

Pause revokes queued and in-flight work. Cancel stops current work without changing saved permission and returns to idle when no other failure exists. A pre-existing persistence failure remains visible and still requires restart; cancellation does not overwrite it. Retry is an explicit action that rechecks source versions and policy; completed batches are not sent again. Restart restores interrupted work as paused. A persistence failure halts sending until restart can verify durable state. Status subscriptions report actual process activity independently of the saved mode.

`activitySummary()` includes the saved learning mode and runtime status without copying the memory catalogue. Status changes notify `atlas-learning/status-changed` observers.

Extraction runs in a model audit session. The Host numbers each source excerpt and resolves model references back to the frozen original. Published custom guidance applies to background extraction and marked answers. New records learned with custom guidance require review, even in automatic mode. A settings preview compares the active and draft rules in distinct audit sessions using an explicitly supplied sample. It returns candidates and available token counts without changing sources, cursors or memory. Its settlements remain readable for usage reporting.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[index.ts](src/index.ts) arranges one extraction at a time and registers the notes resolver and admission verifier. Source watermarks and atomic cursors belong to Atlas memory. Conversation recovery freezes only its captured event prefix as paused; future turns enter the same per-session intake queue. Updating a note cancels older queued or active versions. Source and exclusion checks run again before submission and admission.

Procedure proposals remain pending for owner review, even in automatic mode, and skip the automatic admission model. Format preferences remain profiles. Source permissions and learning pause are unchanged.

[proposals.ts](src/proposals.ts) validates strict JSON with exact citations and stable proposal identities. [questions.ts](src/questions.ts) fixes five independent value, support, relation, scope and impact questions. [admission.ts](src/admission.ts) reads facts from durable decision audits and rejects stale question, connection or threshold versions. The service holds no second source store and cannot authorize knowledge by a model's self-reported approval.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Background extraction

#### What the model sees

The independent native Agent receives extraction instructions, authorized source text and related records. Background and answer-feedback extraction share rules for distinguishing conclusions from procedures, writing short titles and selecting useful entities. Its logged `atlas-memory-learning` message cannot become owner teaching evidence. Jev receives the same frozen evidence and proposal only when its knowledge purpose is enabled. The extractor compares a lasting fact change with the relevant record’s period and can suggest an effective date from its cited source. The source timestamp supplies the reference for any relative date. An ambiguous start needs human confirmation. The learning prompt excludes one-off rescheduling and plans without a confirmed decision. A source-backed entity claim carries a subject, property, value and whether multiple values can coexist. Claims enter human review.

#### Token effect

Each batch sends one extraction request. Only automatic mode with a calibrated threshold sends eligible fact additions or supporting evidence to Jev. Revisions and proposals with entity suggestions remain for owner review. No request is automatically retried after cancellation or restart. Limits bound submitted text rather than silently truncating evidence.

#### KV Cache effect

Ordinary conversation prompt prefixes are unchanged. Extraction and decision requests have independent provider cache behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Material capture currently covers native Atlas notes. It does not crawl arbitrary files, websites or external accounts.
- Forgetting excludes future knowledge use and reintroduction; native historical Session audits follow their own retention. It does not erase those logs.
- Protocol tests use controlled local models. Real Jev quality, cost and business thresholds require a separately authorized evaluation corpus.

<a id="dev-note"></a>
### Dev Note

None.
