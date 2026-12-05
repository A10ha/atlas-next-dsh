# Atlas workbench SDK recording

English | [中文](README.zh.md)

This authored recording uses a local controlled LLM adapter, never an online model. The shipped `dsh --profile sdk` subprocess owns the real Agent loop, native workflow tool, isolated retained preset, native PTC runtime, child Agents and JSONL persistence.

The three turns cover a native workflow with two loop tasks and one nested task; a workflow failure; and root cancellation while a native child executes `working_directory`. Historical Atlas flow definitions are restored read-only and no new Atlas run is written.

`atlas-workbench.snapshot.ts` checks the saved domain, child Session count and actual child inputs. Generic `sdk.snapshot.ts` replays the same Session input and checks notifications, results and parent/child JSONL. The retired ToolFlow recordings are preserved byte-for-byte under `packages/atlas/atlas-workbench/tests/fixtures/retired-toolflow/`; they document historical input rather than an available execution path.

Initial authoring: `rtk proxy env DSH_ATLAS_AUTHOR=1 node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/sdk/atlas-workbench.snapshot.ts --maxWorkers=1`. Normal runs omit `DSH_ATLAS_AUTHOR`. Generic expected outputs are refreshed with `rtk proxy env DSH_SNAPSHOT=refresh node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/sdk/sdk.snapshot.ts -t atlas-workbench --maxWorkers=1`.
