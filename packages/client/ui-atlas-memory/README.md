---
description: "Review scoped knowledge, choose learning permissions and remember reusable practices in Atlas."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-memory

English | [中文](README.zh.md)

## Summary

Search, inspect, correct and forget scoped knowledge in Memory library. Review learned facts beside answers, choose future learning permissions in settings and use temporary mode to disable long-term memory. Methods require independent validation and explicit adoption.

Open a turn’s memory references to see each item’s text and scope. Use the inline actions to expand the source, revise the memory or exclude it for that question. Exclusion leaves the saved knowledge available elsewhere.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Select **Learn from this answer** to organize one reply, even when background learning is paused. The compact **Memory status** icon opens progress, restrictions, manual entry and the exact learned content, scope and source before confirmation; identical content and source appear once. A memory you confirm stays available after undoing or switching the vote. A restricted answer offers **Write a memory**, saving only the words you enter to this chat. A dislike initially rates the answer; its reason can flag a specific recalled memory. Select the active thumb to undo or the other thumb to switch.

The library, manual editing and recall settings use the memory service. Learning controls and answer feedback are available when the Client also has the Atlas learning service.

When the host supplies a source navigator, memory details, past revisions, proposal citations and entity evidence can open the exact saved conversation message. The action requires a saved session and message ID. The excerpt remains readable if its original message cannot be opened.

The Atlas product mounts the Host and client plugins together. The library has three tabs: Content, Entity graph, and Pending review. Content defaults to available confirmed memories, including adopted practices. Use the Practices filter to find a procedure, or select All to search materials as well. Memory scope and state filters stay visible, and records name their project or conversation when known. The toolbar groups cards, list and Refresh. Selecting a row opens nearby details. Short text edits stay there; More options opens the full editor. Long text and methods use a single editor entry, restoring the collection position on return. Method checks run in that workspace. The New menu in Content offers New memory, Teach a practice, and New material. Practice details open the sample checks. The detail card offers state actions directly and asks for confirmation before forgetting a memory. View connections opens a graph of this memory’s entities and relationships. Select a node to inspect its details.

Open Memory preferences from the library header or Settings. Choose manual teaching, preparation for review, or automatic learning with decisions for key changes. Source permissions and pause controls belong to background learning; explicit answer marks remain independent. Memory preferences describes unavailable automatic saving as preparing candidates for confirmation. Idle learning details stay there; active work and failures remain visible in the library. Learning model and advanced options contains model selection and saved conversation restrictions. Search maintenance and semantic preparation contains local-index and vector preparation controls; errors remain visible. Enabling permission does not scan history. Provider and default-model changes refresh the model catalog. Settings compare the observed policy revision, and recall independently controls use of saved knowledge.

In Memory preferences, expand Learning rules to edit extraction priorities, exclusions and examples. Compare the draft with the active version using a sample, then publish or select a prior version in history. Expand Knowledge relationships in the entity graph or memory details to verify direction and excerpts. Reviewers can choose which suggested relationships to save with the knowledge.

Existing capture opt-outs and conversation overrides remain available under Existing memory restrictions only when saved restrictions exist. They constrain background learning alongside new source permissions and do not disable explicit knowledge management. Clearing conversation overrides requires inline confirmation before applying global settings.

The native conversation header offers temporary mode, which turns off long-term memory reading and learning together while retaining native chat logs. Explicit teaching in that mode reports the conflict instead of silently saving. Turning temporary mode off is another explicit action.

Pending review lists candidate memories, practices awaiting adoption or rechecking, and pending or outdated learning proposals. The proposal view compares the current and proposed text side by side when space allows. Evidence and entity suggestions sit next to the change on wider screens and below it on narrow screens. Review actions stay together at the bottom. An exact candidate and its pending addition share one review row. In a new proposal, expand **Compare related knowledge** to add its evidence to a selected record and keep that record’s wording. Confirming a candidate moves it to Content. Recent changes is available in this tab when receipts exist. Proposal review compares the observed old value, proposed knowledge, readable scope and source excerpts. Source-backed entities are selected for creation or a unique same-name, same-type scoped match by default; change or cancel each selection before confirming. Accept, adjust and accept, ignore, and source exclusion use Host authorization and version checks. Missing evidence and outdated versions cannot be accepted; failed edits retain their draft across main-panel navigation. Recent changes offers current knowledge and undo only while the receipt's exact version remains current. Forgetting has no restoration button. Memory tool summaries follow the conversation tool font size and row height. Entity calls show their title as soon as the action is known. Expand a row for the result, current knowledge and eligible undo. Forgotten knowledge shows its recall exclusion without a restoration action. Recorded requests and results remain available through trajectory inspection.

New memories and material excerpts require an explicit scope before saving. Scope fields select workspaces and sessions by name, with manual path or ID input when needed; project scopes use canonical absolute directories. Existing revisions retain their scope, entity references, source and validity unless explicitly changed. Detail and edit views show entity names as compact, type-colored text tags. Select a tag to see the entity name with its type and scope at the upper right, followed by its description and aliases. In the full editor, add or remove references beside the scope field. More options contains title, type, candidate state, source evidence and validity. Teach a practice shows content and an explicit scope without requiring a model or JSON. Save remembers faithful owner content; Save and use in future adopts an explicit revision. Generated candidates expose Use in future, Edit and Do not save in answer memory details. Practice details, answer review and references render the saved Markdown without changing its text. Review and reference dialogs scroll within the window for long procedures and sources. Advanced sample checks retains the structured composer, example and raw output. Saved plans survive reload; unsaved teaching and preview drafts survive main-panel navigation within the plugin instance. Leaving the panel does not cancel Host-owned preparation. Cancellation targets the exact preparation or validation ID. Text tasks with an exact JSON result are supported; commands and tools are not executed.

Settings → Models and providers also offers Memory embeddings. The collapsed card shows the saved model ID, recall mode and latest request status; tap its information controls for details. Expand Configure to set a complete OpenAI-compatible embeddings URL, an embedding model ID, and either a provider credential reference, a separate write-only API key, or local service authentication without a key. Save before testing; tests use fixed sample text and do not enable semantic recall. Enabling recall sends queries and accessible confirmed memory to the selected endpoint and may incur charges. The form keeps drafts when collapsed or refreshed. If the saved revision changes, reload the saved values before saving or testing. Failed requests fall back to lexical recall. The status updates when the saved connection check finishes and shows the observed dimensions, cached entries and last request time. Memory vectors persist locally across app restarts; reuse checks the model and current memory version, while scope permissions still apply. Cancelled tests retain connection facts without success or failure feedback. Read failures provide one refresh action in either disclosure state.

Under Search maintenance and semantic preparation in Memory preferences, select an exact personal, project or session scope and explicitly start or continue preparation. Progress shows prepared, total, remaining and failed records; stopping retains completed vectors. A task in another scope is identified before starting more work. This task has its own busy state, so knowledge editing remains available. Settings or permission changes invalidate old work and responses. Refresh and reconnect only read status. Foreground queries prepare no cold records by default and may have partial semantic coverage until preparation completes. Rebuilding the local text index does not prepare vectors.

Preparation progress appears in the top memory indicator. Open its details for task counts, or use Memory preferences to stop or continue preparation. A terminal result appears once as a brief notification; it does not reserve space below the composer or replay after reconnecting.

Entities offers a bounded graph and a separately paginated catalog. Apply a scope, search term and entity type to query the full catalog before graph limits. Graph results include matching objects and their direct semantic neighbors; list results show exact matches with current memory and relation counts. Confirmed enabled evidence is shown by default; candidates require an explicit choice and use dashed relations. Withdrawn, disabled, expired and forgotten evidence is excluded. The view reports truncation and refresh clears old sources before accepting a new projection.

Entity types distinguish people, organizations, projects, products or systems, tools or technologies, resources, concepts and unclassified objects. Existing objects without a type remain unclassified until reviewed. Equal names can have separate IDs, types, aliases and distinguishing descriptions. Editing compares the observed revision. Merge only duplicate records of the same object; original reference IDs allow an explicit undo. Remove entity detaches references and relationships while retaining knowledge. Forget related knowledge previews every affected record, including inactive records and merged identities, before submitting their exact versions; a changed preview requires reopening it.

In the entity graph or list, open **Classify unclassified entities** and select **Start classification** for the applied scope. Evidence-backed types apply automatically; the panel separates applied, insufficient-evidence and failed counts. Pause cancels in-flight requests and keeps progress; resume checks only remaining or failed items. Stop retains saved types and ends the task. Progress survives page changes and browser reloads; the background activity detail links back to this task. Existing entity editing and classification evidence remain available. The graph and list use type colors with a text legend; relation evidence keeps solid or dashed lines. Use **Refresh** to reconcile an unavailable task or model catalog.

Memory creation, revision and read-only details offer explicit entity references within the selected scope. References do not create semantic relationships. Optional validity fields use local time; the end time is exclusive, and empty fields mean no known limit. A learning proposal can create a suggested entity, select an existing versioned identity, or save only the knowledge in the same review. Names alone never bind identities. Memory preferences shows local index state, indexed entries and cached vectors, with a local rebuild action that does not call a model. A ready local index does not imply complete semantic coverage.

The entity toolbar keeps search, scope and view selection visible. **Filters** groups entity type, connection status, candidates and merged entities. **Time** opens the historical, comparison and recorded-time fields directly. Both panels float over the graph or list. The fixed-width scope menu opens a searchable project or session list. Selecting a scope applies the filters to both views immediately. The query button applies other pending filters or refreshes the applied query; a failed query keeps that refresh control. When filters have changed, retrying the applied query remains separate from applying the new filters. Entity list mode uses full-width rows showing aliases, types, descriptions and actual association counts; row details use the same anchored panel as content. The entity graph uses `react-force-graph-2d` with colored evidence states and an inline legend outside the canvas. Node names participate in label placement at every zoom level, including isolated nodes. Names sit next to their node with a consistent gap and no leader lines. Names and relation labels share collision avoidance around nodes, text and floating controls; crowded low-priority labels are omitted until space is available. Relations show direction arrows; their label pills appear only when the relation or its connected node is highlighted by hover, selection, keyboard navigation or search. Selection emphasizes the current node and its direct connections, or the selected relation and its two endpoints. Relation details name the source and target entities above the supporting memory and original excerpt. Select either endpoint to read its description and follow its other relationships.

Typing highlights names, aliases, relations and their memory text in the current graph; Apply scope queries the full catalog. Selecting a result locates it and opens its evidence. Dragging a node elastically moves its connected component, then fixes the settled positions; disconnected components remain fixed. Reduced-motion preferences disable this linked motion. Drag the background to pan, and use the wheel or zoom controls to zoom. Home fits visible nodes; arrow keys browse nodes and Enter opens details. Search, selection, neighborhood filters and graph/list switching preserve the current layout. Focus on connections explicitly isolates a neighborhood. The detail panel overlays the right side without resizing the canvas and moves below it on narrow screens. It shows identity metadata, scope and current source evidence. Colors describe evidence status.

Saving waits for the Host response and reads the authoritative library back. A stale version displays a conflict without overwriting another edit. Editors retain failed drafts and ask before discarding changes. Confirmation, withdrawal and forgetting operate from read-only details on the saved version; editing a memory revises its body, title and scope while keeping its source read-only. Transport failure displays a retry error without claiming that the write failed or succeeded. Forgetting requires confirmation and removes independent memory text and evidence; immutable session logs remain under their native retention policy.

For a lasting fact change, open its proposal in Pending review and confirm the changeover time. Set “View as of” in the entity graph and apply the filter to see dated facts and supported relations valid at that time. The fact timeline shows each accepted period’s effective dates, recorded time and evidence. Confirm and add relationships through the existing relation editor. Open Time options to set a range end, compare another point, or constrain evidence to what was known by a date. Review lists overlapping single-value conflicts with the prior evidence. Select the entry to replace and confirm the changeover time.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One object-layer controller owns the cached remote read, mutation status and reconnect refresh. A disposable native invalidation stream updates background proposals, receipts and validation results without polling; notifications during a write are merged into its subsequent readback. Shared workspaces retain proposal and method drafts without copying authoritative domain records. A shared scope Factory supplies memory, entity and material-candidate forms; a plugin-owned observable reads the native model catalog without changing any Session model. Pure components receive the observable source and domain callbacks through slot injection. All dictionaries and registrations belong to the plugin lifecycle. The service owns persistence and model-facing behavior; see the [Host package](../../atlas/atlas-memory/README.md). The Canvas adapter owns mutable simulation objects separately from domain records. Its disposable size and theme observers supply numeric drawing-buffer pixels and resolved colors; CSS owns layout. Coordinates and the camera remain local to the mounted view and are not saved to memory data.

Proposal actions and preparation-scope controls use the shared [keyboard focus and hover rules](../../../docs/web-styling.md); touch actions remain available without hover.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Workbench actions

#### What the model sees

The client sends no model context. User operations call `atlasMemory.create`, `atlasMemory.edit`, `atlasMemory.methodCandidate`, `atlasMemory.prepareMethod` and `atlasMemory.validate`; their model-facing effects are documented in the [Host Model Experience](../../atlas/atlas-memory/README.md#model-experience).

#### Token effect

Zero direct input. AI preparation, independent probes and later recall use the Host service limits.

#### KV Cache effect

None directly. Explicit memory edits and probe actions use the Host service, which owns their request and cache effects.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits affect use and maintenance of this package.

- Entity management, validity and local-index actions provide all eight interface languages; older controls retain their configured locale fallback.
- A failed invalidation stream keeps cached knowledge visible with an error; refresh or reconnect is needed to verify its current state.
- Entity relation fields select exact entity IDs within the memory scope; the Host also rejects scope-invalid relations.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
