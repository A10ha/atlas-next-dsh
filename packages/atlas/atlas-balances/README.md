---
description: "Read provider account balances on demand through native credential references."
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-balances

English | [中文](README.zh.md)

## Summary

Query a provider account balance without changing model connections, local usage or shared budgets. Configure the response format, HTTPS endpoint and native credential reference explicitly. Refresh manually; retain the last successful value with an expired label after failure. Missing and unsupported queries display no inferred amount.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

The Atlas profile mounts this service and its controls in Models and providers. The `queries` configuration maps exact provider route ids to `adapter`, `endpoint` and `credentialRef`. Supported response formats are DeepSeek `/user/balance` and OpenRouter `/credits`. OpenRouter requires a management key. Choose the format for each route; no provider is selected automatically. Native settings save references only; native credentials own the secret. Reset removes the user override and may reveal a profile-supplied query.

`catalog()` reads local metadata without external requests. `configure()` uses the observed settings revision and does not query. `refresh()` sends an authenticated GET and coalesces concurrent refreshes for the same route. `cancel()` aborts the active query. Redirects, embedded credentials, query strings and fragments are rejected. HTTPS is required except for loopback HTTP used in controlled tests. Cancelling a query preserves the last balance, observed timestamps and real failure.

Configure `timeoutMs` (default 6000), `staleAfterMs` (300000) and `maxResponseBytes` (65536) through the profile. Provider-reported currencies remain separate. OpenRouter remaining credit is its remote total minus remote usage, never minus the local Atlas ledger. Last-success timestamps and query failures remain visible. Cached values are volatile and clear on restart or endpoint/reference changes.

## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The service uses native LLM route identity, settings compare-and-set and credentials resolution. A bounded streaming response is parsed with strict format validation; errors expose a stable code and optional HTTP status, excluding response bodies and secrets. Each active query owns an abort controller. Configuration changes cancel obsolete work and discard its cache. Disposal aborts and drains active requests, including waiting for a credential resolver; late completions cannot republish results.

</details>

## Model Experience

### Account balance queries

#### What the model sees

The authenticated `atlasBalances` Remote exposes catalog, configuration, refresh and cancellation to the provider settings UI. It contributes no tools or model messages.

#### Token effect

Reading or refreshing balances starts no model request and consumes no model tokens.

#### KV Cache effect

Balance queries and settings do not modify conversation content or request prefixes.

## Known Limitations and Deferred Work

- Balance access depends on the configured provider API and account permissions. Chat access does not imply balance-query access.
- Responses use the two documented formats; arbitrary scripts and automatic endpoint discovery are unsupported.
- Values are provider reports with freshness timestamps, not guaranteed real-time billing. Cached balances are excluded from portable backups; query configuration is included as native user settings and credentials must be restored separately.
- Account balances do not enforce shared chat budgets, and local calculated costs do not reconcile an account balance.

<a id="dev-note"></a>
### Dev Note

None.
