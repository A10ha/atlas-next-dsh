---
description: "Atlas personal memory, reusable work, channel Bots, costs and current application recovery."
kind: "package-group"
---

# atlas/ — Personal agent domains

English | [中文](README.zh.md)

## Summary

Keep reviewed personal knowledge across conversations, reuse methods and workflows, and connect channel Bots to native DSH Agents. Track actual usage and budgets, then back up Atlas-owned data separately from conversation logs. Each package below owns its data and user controls; the Atlas application bundle composes their Host services and Client workbenches.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Choose the package that owns the capability and its durable data.

| Package | Responsibility |
|---|---|
| [atlas-agents](atlas-agents/README.md) | Managed roles, AI drafts, Skill sources and MCP services |
| [atlas-browser](atlas-browser/README.md) | Explicit browser mode with isolated native Playwright sessions |
| [atlas-memory](atlas-memory/README.md) | Scoped evidence-backed memory and reviewed reusable methods |
| [atlas-learning](atlas-learning/README.md) | Opt-in incremental extraction and reviewed knowledge admission |
| [atlas-decision](atlas-decision/README.md) | Shared Jev Choice connection and durable decision audits |
| [atlas-approval](atlas-approval/README.md) | Session-scoped semantic review of confined native file mutations |
| [atlas-workbench](atlas-workbench/README.md) | Quick notes, materials and retained historical ToolFlow data |
| [atlas-channels](atlas-channels/README.md) | Four platform adapters, routing, identity and desktop takeover |
| [atlas-costs](atlas-costs/README.md) | Price versions, actual usage and shared budget admission |
| [atlas-balances](atlas-balances/README.md) | On-demand provider balances through native credential references |
| [atlas-recovery](atlas-recovery/README.md) | Current application snapshots, automatic local backups and restart restore |

<a id="related-documentation"></a>
## Related documentation

The domains extend existing execution and storage mechanisms; their package references own the Atlas-specific behavior.

- [Atlas subsystem](../../docs/subsystems/atlas.md) — public types and service APIs for the five domains.
- [Atlas application bundle](../bundle/atlas-app/README.md) — the profile composition and Client workbenches.
- [Native Agent and Session core](../../docs/subsystems/core.md) — execution ownership and lifecycle.
- [Native storage](../../docs/subsystems/storage.md) — persistent domain storage.
- [Architecture](../../docs/architecture.md) — DSH services and extension points.

<a id="dev-note"></a>
## Dev Note

None.
