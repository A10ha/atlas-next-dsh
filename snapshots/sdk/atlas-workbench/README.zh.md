# Atlas 工作台 SDK 录制

[English](README.md) | 中文

本 authored 录制使用本地受控 LLM adapter，不调用线上模型。正式 `dsh --profile sdk` 子进程拥有实际 Agent 循环、原生 workflow 工具、隔离且保留的 preset、PTC runtime、子 Agent 和 JSONL 持久化。

三轮输入覆盖：包含两次循环任务和一次嵌套任务的原生 workflow；workflow 失败；子会话执行 `working_directory` 时取消根会话。历史 Atlas 流程定义以只读方式恢复，不产生新的 Atlas 运行记录。

`atlas-workbench.snapshot.ts` 检查持久领域、子 Session 数量与真实子任务输入。通用 `sdk.snapshot.ts` 回放同一 Session 输入并检查通知、结果及父子 JSONL。旧 ToolFlow 录制原样保存在 `packages/atlas/atlas-workbench/tests/fixtures/retired-toolflow/`，仅记录历史输入，不代表存在执行入口。

首次 author：`rtk proxy env DSH_ATLAS_AUTHOR=1 node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/sdk/atlas-workbench.snapshot.ts --maxWorkers=1`。普通运行省略 `DSH_ATLAS_AUTHOR`。通用期望通过 `rtk proxy env DSH_SNAPSHOT=refresh node node_modules/vitest/vitest.mjs run --config vitest.snapshot.config.ts snapshots/sdk/sdk.snapshot.ts -t atlas-workbench --maxWorkers=1` 刷新。
