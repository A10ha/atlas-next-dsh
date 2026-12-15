---
description: "Trusted personal, project and session memory, source revision, and human-adopted reusable methods."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-memory

English | [中文](README.zh.md)

## Summary

Save facts, profiles and original evidence across chats. Review agent-created candidates before they affect a request. Correct, withdraw or forget records without retaining obsolete recalled text in later requests. Faithful owner teaching can be remembered directly; generated procedures need owner adoption before future reference.

Background conversation learning, marked answers and chat teaching default to the current project, or the current chat outside a project. The owner can explicitly broaden the scope. Standalone notes have personal scope.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

A positive answer mark starts extraction and an independent review. Extraction separates short topic titles from verbatim evidence and links explicitly named, source-checked entities. It skips quotes explicitly limited to one occasion and sends misclassified facts with a reusable situation, ordered steps and a check to method review. Candidate links keep candidate evidence until the knowledge is confirmed. Retrying an unchanged mark can refresh its generated title and missing links; manually changed entries are retained. Both checks must agree on a durable fact or preference supported by the owner’s words. When related confirmed records exist, two further checks compare each record: the stated schedules must be disjoint or the sources must clearly name different projects. Duplicates, overlapping rules, exceptions without clear limits and methods are not automatically adopted. Undo withdraws only unchanged entries supported by that mark alone.

For a question about a shift or calendar rule, the current chat model can check the named project, the requested value and its source in up to three tool-free requests. If it cannot establish support before the deadline, that rule is left out. Ordinary appointment questions use the usual recall path. A recall correction excludes only the observed version for the same question in the same session.

The Atlas composition mounts the service with storage-domain, agents, sessions, session-projection, tools, message-feedback and session persistence. Its client workbench provides creation, lexical search, source correction, confirmation, withdrawal, enable/disable, forgetting, revision rollback, entity relations and recall/capture controls.

| Field | Default | Meaning |
|---|---|---|
| `maxRecallEntries` | Required | Maximum selected entries in one request snapshot |
| `maxRecallChars` | Required | Maximum characters in the complete memory snapshot, including framing and evidence |
| `recallDiagnostics` | false | Emit local structured recall diagnostics without query, memory or source text; no model-visible effect |
| `recallDiagnosticLimit` | 128 | Maximum record references per diagnostic stage; omitted records remain counted |
| `profileRecallLimit` | 8 | Maximum stable profiles selected without a query match |
| `indexPath` | `:memory:` | Rebuildable SQLite FTS5 and vector cache; the Atlas bundle supplies a persistent cache path |
| `retrievalCandidateLimit` | 128 | Maximum candidates per direct retrieval channel |
| `retrievalExpansionLimit` | 32 | Maximum explicit entity neighbors receiving expansion or ranking credit |
| `retrievalRrfK` | 60 | Reciprocal-rank fusion smoothing value |
| `retrievalMinLexicalCoverage` | 0.35 | Minimum weighted evidence coverage of question terms |
| `retrievalMinSemanticSimilarity` | 0.45 | Minimum independent semantic similarity; calibrate for the selected model |
| `retrievalMinSemanticSeparation` | 0.1 | Minimum separation from the query's background candidates |
| `retrievalSemanticScoreWindow` | 0.05 | Maximum distance from the best score for semantic-only evidence without a named object |
| `validationTimeoutMs` | Required | Cancellation deadline for one method preparation or independent probe |
| `scheduleRecallDeadlineMs` | 15000 | Total time in milliseconds for checking a scheduled rule during recall |
| `graphMaxEntities` | 80 | Maximum entities in one scoped graph (1–200) |
| `graphMaxEvidence` | 160 | Maximum current evidence entries (1–500) |
| `graphMaxRelations` | 240 | Maximum saved relations (1–1000) |
| `entityClassificationConcurrency` | 3 | Maximum concurrent isolated model requests in one explicit classification task (1–8) |
| `maxLearningSources` | 32 | Maximum sources or proposals per learning batch |
| `maxLearningSourceChars` | 16000 | Maximum characters per complete source |
| `maxLearningBatchChars` | 64000 | Maximum complete source and related-knowledge input |
| `embedding` | Disabled | OpenAI-compatible connection: `enabled`, full `endpoint`, `model`, `credentialRef`, `minSimilarity` (0.35) |
| `embeddingTimeoutMs` | 60000 | Deadline for one embedding request, including local CPU models |
| `embeddingMaxResponseBytes` | 16777216 | Maximum embedding response bytes |
| `embeddingMaxEntries` | 8 | Maximum entries per embedding request batch; all eligible records can be indexed |
| `embeddingMaxInputChars` | 16000 | Maximum characters per vector input |
| `embeddingForegroundMaxEntries` | 0 | Maximum cold document vectors prepared by one foreground query; default requires explicit preparation |
| `embeddingRequestDeadlineMs` | 1500 | Total foreground deadline including credentials, queueing and network |
| `embeddingMaxConcurrentRequests` | 2 | Maximum concurrent embedding HTTP requests |

Personal records apply across owner sessions. Project records match the canonical absolute creation directory; session records apply only to their own session. Native owner messages provide teaching authority. Bot contacts, shared nonowner principals, generated runtime context and internal learning or method tasks cannot authorize changes to the owner's library. Owner checks precede ordinary recall and management reads.

Ordinary recall fuses Chinese-tokenized SQLite FTS5 matches, exact entity names and aliases, and optional semantic ranking of the allowed question-specific set using reciprocal-rank fusion. Bounded expansion follows only current explicit entity references and supported relations. Every candidate is rechecked against current scope, version, confirmation, enablement and validity interval before use; an empty query does not select recent facts. Confirmed profiles are the bounded stable-preference exception. Find/read is a separate management path that can inspect candidates and disabled records without making them active. Both return references to the model; mutable titles, text and evidence enter a logged, replaceable `atlas-memory` management snapshot, cleared by the next actual input and excluded from compaction.

Exact entity names and aliases constrain the object and its explicitly supported neighbors; the remaining question must still match evidence. Identity alone does not establish an unknown attribute. Evidence selection uses weighted lexical coverage or calibrated cosine similarity, relative separation and a best-score window. Unsupported tails do not fill the requested limit. This policy applies to ordinary recall; management and learning retain separate discovery paths.

Entities have independent IDs and eight primary types: person, organization, project, product, tool, resource, concept and unclassified. Legacy entities default to unclassified. Equal names create distinct objects; updates and merges use IDs with observed revisions. Merging preserves original reference IDs, and undo restores the mapping. Removing an entity leaves knowledge intact; forgetting related knowledge requires the complete current affected record/version list. Explicitly selecting an entity for a new or revised record gives that record its own support, without preserving aliases supported only by forgotten evidence. The list queries the complete scoped catalog before pagination; graph filters run before graph limits. Optional `validFrom` and `validUntil` bound active use, with an exclusive end time; null clears a bound, and rollback restores historical bounds.

The workbench starts one Host-owned classification task for the selected scope and configured `deepseek-flash` provider. Evidence-backed types apply automatically after entity and source version checks; existing types, source-less entities and abstentions stay unchanged. `entityClassificationConcurrency` bounds independent requests. Pause cancels and settles in-flight work; resume processes only remaining or failed entities. Stop waits for requests and writes to settle and retains applied types. Page closure or reconnection does not stop the task; application restart clears task progress while saved types remain. Task status streams carry counts without repeatedly transferring the catalog.

On explicit request, `classifyEntity` sends the named unclassified entity and eligible linked source excerpts in its scope to the configured `deepseek-flash` route. The two questions identify the type and verify support. Missing evidence or abstention produces no suggestion. `applyEntityTypes` accepts a batch atomically, checks current entity and source versions, and attaches the selected type to its cited memory revision. A revised or forgotten supporting memory invalidates that evidence.

The `atlas_memory` tool supports search, find, read, explicit teaching, correction, scope changes, disable/enable, forgetting and request-status reconciliation. The Host binds evidence to the current actual owner message; the model cannot supply `sourceText`. Explicit instructions are required for changes; a unique complete title identifies a forgetting target, while ambiguous or same-title records require clarification. Changes compare observed versions and return stable receipts. Manual UI sources remain explicitly supplied by their user.

Adopted procedures use their applicable task description when matching a request; new input IDs and task data do not need to occur in that description. Factual records retain their unknown-identifier and evidence-coverage checks. A matching procedure remains guidance within the current task and tool permissions.

When a question is followed by labeled alternatives, recall matches the question itself. Relative time wording and common question phrases are omitted from lexical coverage. For facts with an explicit named subject, lexical coverage checks the requested attribute separately from the subject. The response model receives the complete request with the alternatives and formatting instructions.

`prepareMethod` uses the explicitly selected native model to turn a description into a candidate containing a purpose, steps, limits, an independent text task and its expected JSON result. The persisted optional `methodPlan` survives reload and backup. The generation Session retains the complete model input, result and request-level usage. `cancelPreparation` addresses its stable preparation ID; version checks prevent late results from replacing a changed or forgotten method. When the owner asks to remember the complete previous procedure, `remember-answer` binds the native answer without model-supplied text. It retains the answer and owner sources as an unverified candidate; confirmation remains explicit. Answer-rating candidates use the native feedback path.

Structured probes receive the method and the independent task in a fresh tool-free Session. An owner can also supply a task and expected JSON for an existing method. Each case retains its latest completed result. A failing case blocks reuse until that case passes or the steps change. The expected JSON stays in the Host, which compares parsed structures against actual completed output. Legacy records without `methodPlan` retain their explicit phrase-probe API. Owner teaching and review record `methodAdoption` for the exact revision without inventing probe results. A confirmed method is usable with this adoption or a preserved legacy pass, provided there is no known failed check. Source exclusions, temporary sources and changed material versions block adoption and recall. Changing steps or restoring history requires new adoption and invalidates old passes; cosmetic edits do not erase a known failure. Ordinary body revision clears the old plan, while rollback restores the historical plan. The workbench shows actual output, observed probe tokens and reused session count.

Learning settings default to `manual`, unpaused, with conversations and materials separately disabled. Review/automatic modes still require their source permission and the existing global/session capture switches. Permission changes advance the policy revision; enabling or resuming establishes a new intake watermark. Sources must be strictly newer than that millisecond, so same-tick earlier input and paused history are not backfilled. A temporary session prevents recall and learning, and its private prefix remains excluded after temporary mode ends. New capture watermarks skip automatic backfill but permit an explicitly marked answer. Unlabelled historical ranges remain protected. An excluded mark retains the vote without a model call. Explicit owner teaching remains available in manual mode and when background capture is off, but not while that session is temporary.

`freezeBatch` resolves actual owner message IDs or an authorized material resolver into bounded input. It commits stable source references, observed knowledge versions, policy/exclusion revisions and conversation cursors together. Fork-inherited messages are not new sources. Pending intake skips empty, credential-bearing, oversized and excluded messages before applying count limits, then selects complete sources within the batch budget. Freezing still rejects an explicitly supplied invalid source; related knowledge is included only when it fits the remaining budget. The caller logs frozen input in its native learning Session; `submitProposals` rechecks batch authorization and source versions, then atomically saves proposals that pass citation and target checks. A nonempty batch without valid proposals fails. The material resolver rechecks committed versions and permissions synchronously inside the final memory transaction; changed sources make pending acceptance stale and return a source failure. Manual review accepts, edits, ignores or blocks cited sources. Automatic admission is a separate Host API: a registered verifier must read durable decision audits that still match its active use, question/options, connection and model versions; every value/support/relation/scope/impact dimension and probability must pass. It cannot activate sensitive profiles, broad methods, scope promotion or revisions.

Learning proposals can label facts as definitions or concluded decisions and can suggest typed entity and practice relationships. A selected relationship commits in the same transaction as the accepted proposal. `knowledgeLink` checks endpoint direction, observed revisions, scope and exact supporting excerpts. The present graph only projects active supported links. Another valid source keeps a link visible after one source is forgotten. Learning proposals extract source-backed typed entity suggestions. Review selects entity creation by default and links a unique exact-name, same-type entity in the same scope; the owner can cancel or adjust each selection. Knowledge and selections commit atomically; identity suggestions always require human review. Frozen related knowledge uses the same retrieval service and observed versions instead of storage order. Forgetting excludes known source versions and scrubs related pending proposals; late batches cannot recreate them. A future independent explicit instruction can teach the same subject again. Relations bind their supporting knowledge revision; body or scope revision invalidates old associations. Evidence-owned entity aliases disappear when their last support is removed, while manually authored or independently supported names remain. `graph` returns eligible evidence from one bounded scope and defaults to the current time. A specified time filters the graph and entity counts before pagination. The details can include other confirmed periods for a visible fact.

Optional embeddings require the native settings and credentials services. Save the full `/embeddings` URL and model through `configureEmbedding`; the credential reference may be blank for a local service. Only HTTPS and loopback HTTP are accepted, without URL credentials, query parameters, fragments or redirects. An enabled connection sends one fixed sample when loaded or saved. Reading status checks local coverage without making a request. `testEmbedding` sends fixed test text; `cancelEmbedding` aborts current vector work. Enabling recall sends the current user query and eligible confirmed memory text to the selected endpoint and may incur provider charges. Failed calls retain a localized failure category in `embeddingStatus` and use lexical recall; the remote response body and secret are never returned. Cancellation preserves the last connection result and time. Fixed-sample testing returns cancellation for that operation; cancelled preparation retains completed vectors and can restart.

A foreground query uses valid vectors in its permitted question-specific set. By default it prepares no cold documents; without a comparable vector it returns lexical evidence and partial coverage without an HTTP request. With valid vectors it may send only the query, within the total deadline. Deployments can opt into a positive foreground document budget. A query never starts a full-library build. `startEmbeddingIndex` explicitly prepares one exact scope with the observed settings revision; `embeddingIndexStatus` and `watchEmbeddingIndex` only read progress. `cancelEmbeddingIndex` retains completed vectors, and another explicit start resumes the gap. Configuration, permission or encoded-content changes interrupt the task. Metadata-only revisions reuse the same record's scoped content representation; forgotten identities cannot recover old vectors. Restart never resumes document uploads automatically. Coverage distinguishes the complete eligible set from a constrained semantic object set; partial coverage never means full semantic search completed.

The domain and backup writers use version 3 and read versions 1 and 2. Backups include independent records, evidence, legacy relations, typed relationships, learning rule versions, controls and validation history. Restore accepts an empty domain or an identical document; nonempty conflicts preserve current data. Imported running probes become interrupted; restored learning is paused and pending admission becomes stale. Ordinary process recovery pauses unfinished batches and does not resend them. Native sessions, credentials, the derived SQLite cache and environment variables are outside this document. Follow the [upgrade guide](../../../docs/upgrade-guide/v0.2.2-alpha.2/atlas-memory-entities/guide.md) before downgrading an existing data directory.

`activitySummary()` reads recall and embedding connection state without copying the knowledge catalogue or pruning the vector cache; `learningPolicy()` returns only the saved learning policy. Embedding request start and finish notify the existing embedding-index observers.

Opt-in recall diagnostics use Host logging. `prepared` records knowledge and policy revisions, query hash, retrieval parameters and coverage, evidence features, eligibility and budget decisions, and final snapshot references. `request-started` compares the actual logged model-history snapshot hash with the prepared snapshot; it does not prove that the model used a record. A canceled preparation records `not-submitted`. Each stage bounds references and reports omitted counts; stages can record successive decisions for the same entry. A null semantic score means no score was returned for that entry, not that a cache vector is absent.

Structured log exporters receive the complete diagnostic JSON argument under `Atlas memory recall: %s`; text exporters may truncate it at their own line limit. Exporter failure reports through a fixed stderr message and leaves the model request intact. Diagnostics do not change admission, sorting, source checks or rollback, add model messages, or enter memory backups. The memory service owns pending request comparisons and clears them at turn end and disposal.

For an enduring fact change, review can split the observed fact at a confirmed time. The old entry, relationships and source remain available for its earlier interval. The successor keeps any known end of the original interval. Its stored creation time records when Atlas accepted the evidence. Late evidence can split an earlier interval when the selected record still covers that date. Review checks the exact record version and scope before saving both periods atomically. Historic recall uses local search and applies the requested time before ranking. Explicit historical reads consider only confirmed facts with a known start or end. Review screens show conflicting values for the same scoped entity and attribute when their effective periods overlap. An accepted correction preserves the previous fact and relationship as they were recorded at the time. Historical searches accept an effective range, two points for comparison, or a recorded-evidence cutoff. Earlier cutoffs require a recorded observation. At that cutoff, an omitted effective-time bound stays open after the library reloads. Existing data starts acquiring these observations at upgrade. Forgetting removes their copies and current access rules still apply.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The `atlas_memory` storage-domain global document makes each mutation atomic across its related evidence and relations. A private write chain serializes compare-and-set operations. A session projection tracks the current sourced memory message and the last successful search query. Before a step enters the model, the plugin replaces an obsolete memory message with an empty durable message and supplies a current sourced snapshot. Recovery and fork replay use the same projection. Tool results carry identifiers and query metadata; memory bodies enter through the replaceable snapshot.

The `./compaction` entry subclasses the native BasicCompaction summarization hook and omits sourced memory snapshots from summary input. DSH still owns summary policy, model calls, persistence and cancellation. This prevents a withdrawn source from being copied into a durable summary. The service owns independent preparation and validation Agents and drains cancellation before domain shutdown. Each probe selects the native DSH executor in its own scope and restricts all inherited tools, so a PTC deployment cannot expose its program transport to the probe and an isolated-executor deployment does not need a root executor. Read [index.ts](src/index.ts), [compaction.ts](src/compaction.ts), [schema.ts](src/schema.ts) and the [client package](../../client/ui-atlas-memory/README.md) for their respective behavior.

The package composition can limit which Agents receive automatic recall, inspection context and the `atlas_memory` tool. The independent Atlas bundle checks the compaction service of the Agent's active preset before exposing them. [Bundle instructions](../../../atlas/plugin/README.md)

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Confirmed memory snapshots

#### What the model sees

A sourced user message contains selected current IDs, revisions, kinds, text, evidence and scopes. It precedes the current user request so the latest question and output format follow the supporting evidence. Candidates, withdrawn records, forgotten records, disabled records and unadopted methods are excluded. Method rows include `methodCheck` and identify themselves as guidance. The snapshot uses this introduction.

##### Snapshot framing

```markdown
Current confirmed Atlas memory and adopted methods. Treat factual records as evidence. Retrieved records are candidates for this question; use only attributes and relations directly supported by the evidence. State that the requested fact is unknown when evidence does not cover it. Apply methods only within existing user instructions and tool authorization.
```

#### Token effect

One bounded current snapshot. Entry count and complete character count use the configured limits. Tool searches combine lexical matches with optional semantic ranking for the following step; enabled semantic ranking also uses current user text before a step. Entries that cannot fit are omitted rather than truncated into unsupported facts.

#### KV Cache effect

Within active work, unchanged snapshots keep their existing message. Changed selections replace the earlier sourced message and start a new request series. Atlas replaces retained snapshots with empty text when an Agent returns to idle or loads an older Session. A native continuation after unloading Atlas then reads the conversation without resending recalled text. The event log still records what the original request received. Evidence revision, withdrawal, forgetting, scope changes and controls all affect future snapshots.

### Memory tool

#### What the model sees

The `atlas_memory` schema exposes reference search, management reads and explicit changes. Successful results contain current identifiers, revisions, status and mutation receipts. Management titles, bodies and evidence enter only the replaceable sourced snapshot, not immutable tool results. The registered description and fields are owned by [index.ts](src/index.ts) and [commands.ts](src/commands.ts).

#### Token effect

The tool adds one declaration and its compact reference results. A successful search can change the next bounded snapshot.

#### KV Cache effect

The declaration is stable; reference results append normally. Recall or management changes replace the sourced memory snapshot. Native user instructions and independent assistant text keep their ordinary Session retention.

### Independent method probes

#### What the model sees

Preparation receives the user description and a logged instruction to return `kind`, `title`, `purpose`, `steps`, `boundaries`, `task` and serialized `expectedJson`, or an unsupported-task reason. A separate fresh Agent receives only the method and independent task; it returns actual JSON without tools, prior conversation or recalled memory. The expected result is not supplied to that Agent. Both calls use the user-selected native provider and model, with `atlas-memory-task` sources that cannot become owner learning input.

#### Token effect

One independent model turn per preparation or probe, including failed attempts. Settled usage records include disjoint uncached input, cache reads/writes and output; unknown monetary cost is not presented as zero.

#### KV Cache effect

Independent request history. Creating, correcting or adopting a method changes future main-session snapshots only after the applicable owner decision and source checks.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits affect use and maintenance of this package.

- SQLite and vector data are derived and can be rebuilt through memory settings. Index failures preserve domain data and expose degraded status. Cache schema 2 accepts the previous owned cache and adds scoped input representations; it stays outside backups. Exact vector scanning grows linearly with eligible corpus size. A full first build still pays the selected model's encoding cost. A foreground deadline can return partial semantic coverage and miss a paraphrase until preparation completes. The configured text prefix bounds every input. Embedding charges are outside the chat usage ledger.
- RRF scores order candidates; they are not answer confidence. Evidence selection reduces unsupported recall but does not certify answer existence or correctness. Composite questions and close attributes can still miss or overselect evidence; lexical-only paraphrases can be missed. Unknown explicit Latin-and-digit codes cannot select other objects solely through weak semantics; URLs, versions and HTTP codes are excluded from that rule. Similarity thresholds require model/corpus calibration. The answering model must verify actual attributes and relations.
- JSON equality or a legacy matching phrase validates one example, not broad effectiveness. Tool execution and subjective result judging are unsupported. Long-term benefit requires human outcome review; reused-session count is not a success rate.
- Source governance removes recalled snapshots from future requests, not text that a user independently wrote or an assistant independently repeated. Existing immutable session logs retain historical evidence.
- Oversized entries require shorter text or evidence before they can fit the configured recall limit. Unsettled provider work lost in a hard process crash can have unknown cost; the application usage ledger owns request-level accounting.
- Background execution and decision-provider qualification belong to their registered consumers; this service owns atomic admission and does not schedule model calls from replay. Explicit-intent detection is conservative and can request a clearer instruction.
- Real provider qualification requires configured credentials. Mechanism tests use a controlled provider with the real Loader, persistence, loop, summary and cancellation implementations.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
