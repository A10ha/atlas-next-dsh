---
description: "Monitor native session token usage and retain historical Atlas billing data for backup and explicit ledger deployments."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-costs

English | [中文](README.zh.md)

## Summary

The Atlas product uses `mode: monitor` to read token usage from native Session settlements. It accepts versioned reference prices for explicit client-side estimates without producing billing entries, enforcing shared budgets or changing model requests. Historical ledger data remains available to backup and restore. Explicit ledger deployments retain the reference-price and budget APIs.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount this service alongside LLM, Agents, Sessions, Session persistence and storage-domain. The Atlas bundle selects `mode: monitor`; the default `ledger` mode preserves explicit existing compositions.

| Configuration | Default | Meaning |
|---|---|---|
| `mode` | `ledger` | `monitor` reads native usage and accepts reference prices; historical attempts, budgets and reconciliations stay read-only |
| `monitorMaxSessions` | 200 | Maximum sessions per query, selected newest creation first |
| `monitorMaxSessionBytes` | 8 MiB | Maximum physical artifact bytes per session |
| `monitorMaxTotalBytes` | 32 MiB | Maximum physical artifact bytes per query |
| `monitorMaxEvents` | 100,000 | Maximum decoded events per session |
| `pricingCatalogUrl` | `https://models.dev/api.json` | Public base text-price catalog |
| `pricingExchangeUrl` | `https://api.frankfurter.dev/v2/rate/USD/CNY` | Dated USD/CNY reference quote |
| `pricingTimeoutMs` | 15,000 | Deadline for each public request and body |
| `pricingMaxResponseBytes` | 32 MiB | Maximum bytes per public JSON response |
| `pricingSyncIntervalMs` | 86,400,000 | Interval while automatic sync is enabled |

`usage` accepts inclusive `since` (or `null`), exclusive `until` and a UTC offset in minutes for local grouping. Optional `interval: hour` also returns actual hourly settlements; omitted or `day` requests retain daily output. `requests` returns each owned settlement with Session ID, event sequence, time, provider, model, token categories and completed/interrupted status, in descending time order. `prices` returns saved reference versions; clients use the latest provider/model rate for explicit retrospective estimates, without rewriting historical attempts. It flushes live Session writers, then reads native persistence without copying message text into a second store. Assistant messages and failed/retried attempts each contribute their last complete usage. Input, cache read, cache write and output are disjoint; reasoning is already included in output. Fork-inherited prefixes supply route context but contribute no additional calls. Subagent sessions contribute their own calls once.

Optional `scope: learning` selects memory extraction, answer feedback, method preparation and validation, entity classification, and Jev knowledge reviews. The report derives category membership from logged message sources and paired review audit events. All usage includes those settlements.

The report separates known token subtotals from calls with missing usage. Sessions exceeding count, physical-byte or decoded-event limits are omitted and counted; unreadable sessions are counted separately. A report with omissions or failures is explicitly partial. A backend that cannot report physical artifact size is omitted rather than read without a size limit. No scan result can establish billing charges or usage outside the retained native Session logs.

`watchUsage` sends an initial invalidation and subsequent native settlement notifications. It transfers no prompts, answers or account credentials. With a `sessionId`, the query flushes and reads only that session. A manual refresh also observes changes made outside this Host. Cancelling a query or unloading the service stops pending reads and releases handles.

Historical backup and restore retain the existing ledger schema and conflict rules. `monitor` startup neither converts pending historical charges nor applies their saved budgets; restore retains the existing rule that interrupted pending records become unknown. New budget and reconciliation writes are rejected with `ATLAS_USAGE_MONITOR`; `addPrice` appends validated reference versions in either mode. Explicit `ledger` deployments continue atomic estimated-reservation admission, historical reference prices, unknown-charge reconciliation and the existing backup format; reservations are estimates and cannot guarantee a final bill.

`syncPricing` fetches [models.dev](https://models.dev/) base text prices and a dated [Frankfurter](https://frankfurter.dev/) USD/CNY quote before atomically saving CNY reference rates. `configurePricing` persists automatic sync, off by default; enabling syncs immediately, then the deployment interval applies, including overdue startup work. `cancelPricing` stops an in-flight sync. Failures retain previous prices and the last successful quote. Only the public catalog and fixed currency pair are requested; no Session data or credentials are sent.

Exact provider/model IDs take priority. For a custom route with a duplicated DeepSeek model ID, sync uses the same ID from the DeepSeek catalog as a reference. Other ambiguous IDs require an explicit source; globally unique IDs match automatically. `pricingCatalog` supports an explicit source binding for aliases and ambiguous models. Manual prices remain effective until an explicit binding selects automatic pricing; a later manual edit takes priority again. `CostLedger.pricing` holds optional preferences, selected sources, latest synchronized references and quote metadata, separately from historical manual prices and attempts. Backup/restore retains this state. `UsageReport.prices` merges effective references; `pricing` reports pending work, last success, unmatched routes and failures. Missing catalog cache prices remain unknown; estimates using those token categories stay unpriced. Tiered and long-context surcharges are excluded. `watchUsage` also invalidates on pricing changes.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`usage.ts`](src/usage.ts) folds durable settlement events into a bounded report. Each read handle's `inheritedEventCount` prevents forks from duplicating prior calls. Read handles close even when decoding, cancellation or aggregation fails. Monitoring does not register `llm/stream` observation. The retained `atlas_costs` domain owns historical backup data; explicit ledger mode alone registers admission and settlement effects.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Native usage monitoring

#### What the model sees

`atlasCosts.usage()` reads the selected local time range; `atlasCosts.watchUsage()` reports when native settlements change. Neither call submits a model request. No prompt section, tool definition or model message. The monitor only reads existing Session events. In explicit ledger mode, admission can still reject a model call through the documented budget failures.

#### Token effect

Monitoring performs no model request and adds no context tokens. Standalone auxiliary requests and embeddings without a native Assistant settlement are outside this report.

#### KV Cache effect

Monitoring never rewrites request messages, tools or retained history and does not invalidate Provider caches.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Reports cover retained native Session logs, not historical ledger amounts or other applications. Removed logs cannot be reconstructed from the old ledger.
- Scan limits can omit an older session with recent activity; the report is then partial. Physical-byte limits do not measure decompressed memory, so decoded event limits also apply.
- Live updates reflect settled calls, not token deltas during streaming. A process loss before settlement may leave no observable usage.
- Remote balances remain separate in [atlas-balances](../atlas-balances/README.md). Public prices and daily exchange quotes are estimates, not provider bills.

<a id="dev-note"></a>
### Dev Note

None.
