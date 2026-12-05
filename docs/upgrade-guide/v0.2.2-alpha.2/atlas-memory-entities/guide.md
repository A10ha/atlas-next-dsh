---
kind: upgrade-guide
description: "Atlas memory writes newer data, creates independent same-name entities, and requires explicit full-scope vector preparation."
---

# Atlas memory entities and retrieval

English | [中文](guide.zh.md)

## Change

Atlas memory writes domain version 2 and accepts version 1. Its JSON backup writer produces version 2; restore accepts versions 1 and 2. Optional entity type, identity mappings and validity intervals affect which records are usable. Older readers cannot safely interpret these decisions. The SQLite search and vector cache is derived data, excluded from memory backups.

Creating an entity with an existing name creates another identity. Integrations that used the name as an update key must use entity IDs and observed revisions through `entityCommand`. Existing untyped entities remain readable as unclassified. Knowledge references and merge mappings preserve their original IDs.

`embeddingMaxEntries` limits each explicit preparation batch, defaulting to 8 instead of 128; `embeddingTimeoutMs` defaults to 60000 instead of 6000. Ordinary queries prepare no cold records by default. Without a comparable permitted vector they return lexical evidence without HTTP; otherwise a 1500 ms total budget bounds query-vector work. Coverage may be partial. Full preparation requires an explicit scoped task and still pays provider encoding cost. Cache schema 2 accepts the previous owned SQLite cache; it is rebuildable and separate from authoritative knowledge. Metadata-only revisions reuse unchanged scoped content.

Ordinary recall selects supported question evidence and may return fewer records or none. Entity identity alone does not establish a requested attribute. Lexical coverage, cosine similarity and relative score thresholds are configurable and need model/corpus calibration; RRF rank is not answer confidence. Management find/read retains broader discovery behavior.

Teaching in chat defaults to the current project or, outside a project, just that chat. For cross-project preferences, ask to save to personal memory. Existing scopes stay unchanged.

## Migration

1. Save an application recovery backup before the first upgraded launch. Keep its data directory separate from any older binary. To downgrade, restore the pre-upgrade backup into the older application's separate directory; do not open upgraded data in place.
2. Keep existing memory data and version 1 backups. The new reader accepts them; a subsequent domain write uses version 2. Verify existing records appear and untyped entities display as unclassified.
3. Update custom entity consumers to retain returned IDs and revisions. Use `revise`, `merge`, `undo-merge`, `references`, `remove` or `forget-related` through `entityCommand`; equal names never authorize an identity merge. Verify two equal-name entities can be edited independently.
4. Review the endpoint, permission, `embeddingForegroundMaxEntries`, `embeddingRequestDeadlineMs` and batch size. Open Memory preferences, select a scope and explicitly start semantic preparation. Confirm prepared/total progress and an older known fact after completion; stopping preserves completed work and Continue prepares missing records. Rebuilding the local text index makes no model calls. The Atlas profile stores derived data at `cache/atlas-memory.sqlite` under its application home.
5. Re-evaluate answerable and unanswerable questions before changing the `retrievalMin*` thresholds or `retrievalSemanticScoreWindow`. Check precision, complete evidence, abstention and partial semantic coverage together. Reconnect and restart do not automatically resume preparation uploads.
