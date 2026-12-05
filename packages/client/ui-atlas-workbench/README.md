---
description: "Edit saved materials inside the Atlas memory library."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-workbench

English | [中文](README.zh.md)

## Summary

Create and edit materials with file references inside the memory library. Saving retains the note ID and revision for later edits. Materials do not enter memory recall automatically. There is no standalone workbench, ToolFlow editor or run-history launcher.

Quick notes are saved as materials. From a saved quick note or material details, choose **Remember an excerpt**, select the exact sentence and explicitly choose its scope. Only that sentence becomes a confirmed fact. The More menu also offers an editable candidate for review.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The Atlas bundle mounts this browser plugin with memory UI, locale and authenticated Remote services. Content defaults to available memories. The collection toolbar offers Memory (including adopted practices), Practices, Material, and All, with display controls and Refresh grouped together. In All, a notice explains that scope and status filter memories while matching materials remain visible. Reset search and filters restores the current collection defaults when a search returns no matches. If the default view has only hidden states, Show all states widens the list. Text search checks titles, content and source evidence; it does not promise semantic matching. Each memory shows its current state in list and card views. The Disabled filter includes disabled reviewed entries, including withdrawn ones. Combined search also shows the content type. Pagination offers 12/24/48 items. Details follow the selected row without moving collection scroll. Material details show file references and the original answer when present. The More actions menu includes the material explanation. Save explicitly, confirm deletion, and retain failed drafts and content while refreshing or reconnecting. Discarding an edited material requires confirmation. Full-editor drafts and pending writes survive main-panel changes. Retrying an unknown save checks the frozen request before saving newer edits; the full editor remains manual.

Materials open as cards with color, pins, a native image thumbnail and task progress. Choose Cards or List directly in the collection toolbar and filter materials by color. The full editor and floating quick note share a Tiptap Markdown editor with headings, emphasis, lists, checklists and code formatting; the Insert menu provides headings, code, links, tables and image selection. Paste or drop images directly into the text. Previews stay temporary until native admission succeeds; saved Markdown contains attachment references. Upload failure or cancellation retains text, and pending uploads prevent switching notes or disabling the note entry. The material editor places color, pin and file-reference controls below the title and content. Press Enter in the file path field to add the reference. Fast image pastes have their own undo step. Image resources read only references in the displayed Markdown, including admitted images in an unsaved draft.

Use Save as material beneath an answer to collect its text and native images. The current quick-note draft saves before switching; failure keeps that draft open. Reopening the same saved answer retains subsequent edits. Original answer reveals the immutable source snapshot and provides navigation to its conversation. Native image previews use the shared resource lifecycle, and loading failures keep the text and image references visible for recovery.

Use the separate Quick note button above sidebar settings or the editable `atlas.capture` shortcut (Cmd/Ctrl+Shift+J by default) from any page. Desktop prewarms a separate editor page that contains only Quick note and uses the main window’s material services; it starts no application plugins. Closing hides the native window and reopening restores the same draft, while saved materials refresh in the main window. Web keeps the floating note below; Linux Web has no default binding. The floating note has no mask or focus trap, and stays open across page navigation. The default editing area is larger; Expand and Restore size switch between the working size and the available viewport. The formatting bar and footer stay visible while the content scrolls. Drag its title or resize handle; keyboard users can focus either handle and use arrow keys. Minimize, close and reopen retain the current text and position. Reset position keeps the panel reachable after viewport changes.

The floating note keeps its existing automatic save behavior; the full material editor still saves explicitly. Cmd/Ctrl+Enter saves immediately outside composition and keeps the note open. After a confirmed save, More actions → Remember an excerpt opens the same scope-confirmation form as material details inside the note. Returning retains its text and the surrounding task. Unknown memory submissions offer readback instead of blind resubmission; closing and reopening the note retains this form during the app lifetime. New note confirms the current material save before clearing its draft. Stable IDs and observed versions reconcile uncertain material responses. Conflicts offer saving a separate material or loading the saved version. Failed or unknown material writes stop automatic retry; leaving the app with unsaved text uses the browser’s unload confirmation.

Settings → General → Quick note controls global availability and its shortcut. Disabling first confirms pending content, then hides the panel and sidebar action; saved materials remain available in Content. The Host projects the configured live save interval to the client; its deployment setting has no ordinary user form.

Organize as memory candidate copies the selected material revision into an editable fact form and retains its source snapshot. The first view contains the fact and the shared scope selector. Properties holds the editable title and the source snapshot. View candidate opens Pending review, where the candidate can be confirmed for recall. Editing or deleting the material does not change that snapshot; an uncertain candidate write can only be checked, not blindly submitted again.

File references remain saved paths. Use native file previews for their content. Historical definitions and run records remain in the Host backup without contributing product controls.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The memory library owns the `atlas.memory.materials` slot. [index.ts](src/client/index.ts) supplies one plugin-owned catalog and note operations; [Page.tsx](src/client/Page.tsx) renders the combined collection and material editing. The [Host service](../../atlas/atlas-workbench/README.md) owns validation, versions and persistence. This plugin neither starts model turns nor registers a main or sidebar panel.

The sidebar Quick note button uses the same theme-aware neutral ink as the logo on a white surface in light mode and a black surface in dark mode. The floating note uses the shared [elevated surface, scrollbar and keyboard focus rules](../../../docs/web-styling.md); it does not draw a second border around the elevation stroke. In both quick note views, the caret indicates focus in the note body. Save status and New note stay in the footer.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Materials and retained records

#### What the model sees

`apply()` and the material/backup controls register no model-facing tools or prompt content. Confirmed memory recall belongs to the memory service.

#### Token effect

Editing materials and reading backups starts no model requests and adds no tokens.

#### KV Cache effect

These operations do not change a Session's prompt prefix. Any later recalled content belongs to memory selection.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Other clients' changes appear after Refresh or reconnect; the view has no push subscription. File references use the native file capabilities. Unsubmitted editor drafts and any unconfirmed quick-note text are local to this app lifetime; saved materials remain available after reload. If the original material was deleted, plain text can be saved separately; drafts with images or source snapshots remain visible with instructions to preserve their content manually, without silently dropping attachments or inventing a source.

<a id="dev-note"></a>
### Dev Note

None.
