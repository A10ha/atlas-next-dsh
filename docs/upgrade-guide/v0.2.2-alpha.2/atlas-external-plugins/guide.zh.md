---
kind: upgrade-guide
description: "Atlas 的四个社区插件改为按配置档安装。"
---

# Atlas 社区插件改为外置安装

[English](guide.md) | 中文

## 变更

Atlas 此前随应用提供 Answer me with HTML、huashu-design、huashu-nuwa 和 dsh-context。新配置档按需安装这些插件。已有配置档保留插件选择和设置。如果已选插件的文件来自旧应用，安装到配置档前会显示缺失。

## 迁移

1. 打开 **Agent 与工具 → 工具与插件 → 添加插件 → 安装已有插件**。按需填入以下安装来源。

   | 插件 | 安装来源 |
   | --- | --- |
   | Answer me with HTML | `github:QingYunA/answer-me-with-html` |
   | huashu-design | `github:alchaincyf/huashu-design` |
   | huashu-nuwa | `github:alchaincyf/nuwa-skill` |
   | dsh-context | `dsh-context` |

2. 确认安装。此前已启用的插件会按原配置恢复启用。首次安装可自行选择是否启用。在 **已安装** 卡片核对状态。以后可从卡片检查更新，确认目标版本或 Git 提交后安装。
