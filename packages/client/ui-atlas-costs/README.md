---
description: "Monitor native token usage, cache traffic and session activity alongside provider account balances."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-costs

English | [中文](README.zh.md)

## Summary

On stock DSH `0.2.2-rc.5`, expand Remote account balance in Settings → Usage statistics and choose a provider to see its query settings and results.

Open Settings → Usage statistics to inspect native Session tokens, the model heatmap and request logs. Select Learning usage for its own totals and reference-cost estimates. Search provider and model summaries, open conversations and configure reference pricing. Estimates are separate from provider bills and account balances.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Open Settings → Usage statistics, alongside Models and providers. The page defaults to the last seven local calendar days; Today, Last 30 days, All time and Custom dates are also available. Custom dates include both selected local days; today ends at the current time. Invalid or future date ranges are not submitted. The compact overview shows tokens, calls, sessions and cache-hit percentage. The heatmap has one row per provider/model and one column per time bucket. All cells use the same intensity scale relative to the period’s busiest cell. Hatching marks an incomplete scan. Input, output, cache read and cache write are separate; reasoning is included in output and is never added twice. Request logs, Providers, Models and Pricing tabs provide searchable tables with 20 rows per page, expandable token totals and timestamp links to native Sessions. Pricing accepts a currency and four nonnegative per-million token rates, with up to six decimal places. Current reference rates estimate every selected period; missing rates or usage remain unpriced and different currencies never combine. Saved versions remain in backups; these estimates do not create billing records or enable budgets.

The composer shows the current session’s estimated CNY cost across its own settled calls. USD rates use the saved USD/CNY quote. A subtotal indicates unpriced calls. The overview shows estimated spend for the selected period by currency and counts unpriced calls. Each model’s pricing card shows its period estimate, per-million-token rates and source. Sync now refreshes public base text prices and the dated USD/CNY quote together; automatic sync defaults off and runs daily when enabled. Select a catalog source explicitly for local aliases, or import a new route. Manual edits take priority until you select automatic pricing again. Sync controls sit directly above the last success, exchange quote and matching summary. Source, exchange date, last success and unmatched counts remain visible; failed or cancelled syncs retain old prices. Unknown cache rates remain unpriced, and tiered or long-context surcharges are excluded. Sync requests send no conversations or credentials. See [the service](../../atlas/atlas-costs/README.md) for configuration and matching rules. Cancelled syncs use neutral feedback; catalog, exchange and storage failures remain errors.

Counts come from retained native Session settlement events, including retries and subagents. Today and single-day queries use actual hourly settlements. Longer periods combine daily records into daily, weekly, monthly or yearly buckets. On a complete scan, empty intervals and calls without reported tokens display zero. These calls still count towards the request total. Omitted or unreadable sessions produce a partial-results notice. All time covers retained native logs; the UI neither imports old ledger charges nor scans other applications. The information button explains data coverage; refresh failures retain a visible stale-data notice. Hover or tap a cell to read exact counts, or focus a cell with Tab and use Left/Right for time and Up/Down for models. Keyboard selection highlights the active cell. Escape dismisses an open chart status tooltip before the enclosing settings dialog. The Host enforces read limits; see [the service](../../atlas/atlas-costs/README.md).

Expand a provider's remote balance section to configure an explicit response format, endpoint and native credential reference. Saving settings for one provider preserves drafts for other providers. If the same provider's settings changed elsewhere, read back the saved settings before retrying. A successful query shows one shared timestamp and a later distinct attempt retains its own time. Saving does not query. Refresh manually. A failed query retains previous amounts and their timestamp. A separate key creates a fresh credential reference without replacing the inference key. OpenRouter requires a management key. See [provider balances](../../atlas/atlas-balances/README.md).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin contributes Usage statistics to `settings.section` and balances to `settings.models.provider-info`. Native `watchUsage` notifications invalidate a shared snapshot; only a mounted monitoring component reads historical logs. Superseded requests are cancelled, failed refreshes retain visibly stale results, and the native reconnecting stream owns transport recovery. Closing the plugin disposes the stream and pending query. Components receive framework hooks and injected operations; they create no subscriptions. A native table renders model and time headers. Focus moves between cell buttons and the reading follows the active cell.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Usage and balance inspection

#### What the model sees

`atlasCosts.usage()` reads the selected local time range; `atlasCosts.watchUsage()` reports when native settlements change. Neither call submits a model request. No model message or tool definition. The page reads native usage and account metadata; opening a session navigates to its native conversation.

#### Token effect

Viewing statistics, changing time periods and editing balance configuration start no model request. Explicit balance refreshes send account requests; pricing sync requests only public prices and exchange rates.

#### KV Cache effect

Inspection does not append or replace Session history and preserves existing request prefixes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Updates show settled native calls; standalone auxiliary requests, embedding requests and live token deltas are outside this view.
- Missing data never establishes zero charges. Public reference rates and currency conversion cannot establish provider billing.
- Notifications cover the current Host; manual refresh observes externally changed logs.

<a id="dev-note"></a>
### Dev Note

None.
