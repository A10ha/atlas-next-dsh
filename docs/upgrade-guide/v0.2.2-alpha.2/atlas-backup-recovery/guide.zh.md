---
kind: upgrade-guide
description: "当前应用恢复点替代 Atlas 纯领域备份格式与空目录导入。"
---

# 当前应用恢复点

[English](guide.md) | 中文

## 变更

设置 → 备份与恢复保存当前应用恢复点，包含原生会话、附件、角色及受管资源。`atlas-next-snapshot` JSON 格式替代 `atlas-backup` 领域包。恢复在重启后替换当前数据并保留原始目录，不再向空领域导入。原诊断和导出 Remote 方法移除。

独立 Atlas bundle 使用 `atlas-next-plugin-snapshot` 导入领域数据。整应用恢复暂存后，`RestoreResult.restartRequired` 为 `true`。独立 bundle 完成领域导入后，此字段为 `false`。

## 迁移

1. 单独保留已有纯领域备份；当前恢复页不导入或转换此格式。升级不会迁移当前应用数据。
2. 如覆盖 `atlas-recovery` 配置行，请从 [Atlas bundle 补丁](../../../../packages/bundle/atlas-app/cordis.patch.yml)复制当前完整配置，包含 `home`、`maxBackupBytes`、`pollIntervalMs` 和 `defaults`。
3. 打开设置 → 备份与恢复，填写可写目录，保存策略并创建新备份。确认记录出现，查看并恢复能展示当前会话和资源类别。
4. 仅恢复可信备份。核对替换提示后重启使其生效。Bot 和原先活动的自动化任务保持暂停，检查结果后再明确启用。排除项和回退行为见[恢复参考](../../../../packages/atlas/atlas-recovery/README.zh.md)。
5. 调用 `atlasRecovery/restore` 的客户端应先读取响应的 `restartRequired`，再决定是否提示重启。在独立 bundle 中，从设置的「查看未完成的导入」继续被中断的导入，并确认提示消失。
