---
description: "在紧凑图标顶栏查看实时功能状态。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-dashboard

[English](README.md) | 中文

## 概述

七个指示器显示对话模型、记忆、后台活动、判断、MCP、Bot 和备份。后台活动的状态灯在学习时闪动，点开可查看当前状态并进入学习设置。在 macOS 上可拖动状态栏空白处移动窗口。

## 目录

- [使用方式](#use-this-package)
- [实现方式](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

Atlas bundle 将本插件挂载到 `main.status`。配置项 `retryIntervalMs` 控制窗口可见时的模型刷新与状态流重试间隔，默认 60 秒。点击图标查看实时详情或进入所属功能。

在原版 DSH `0.2.2-rc.5` 中，独立包补充顶部插槽，并通过原生 Session Remote 读取默认模型。

桌面按钮为 32px、图标为 16px；触控按钮为 40px，抽屉布局为侧栏开关留出位置。记忆详情自动核对可见任务范围的向量覆盖，无可见任务时核对个人记忆。编码任务显示实际已准备数量、总量和进度，不阻塞应用其他功能。计数仅对应任务的具体范围和配置修订。计数以等宽数字显示在图标右侧，与图标同排。空间不足时较长计数省略，悬停和详情保留完整数值。

绿灯表示可用，黄灯表示部分可用，红灯表示不可用，蓝色独立标记正在运行。模型图标标明所选路由的官方 API 连通或目录收录状态，实际对话请求单独提供结果。断线时撤下旧读数，收到新快照后恢复。

-----

<a id="understand-the-implementation"></a>
## 实现方式

<details>
<summary>内部实现 — 点击展开</summary>

[index.ts](src/client/index.ts) 管理原生注册和一条可取消的状态流。[model.ts](src/client/model.ts) 拒绝过期读取与数据帧，[projection.ts](src/client/projection.ts) 派生六项领域指示器，[Dashboard.tsx](src/client/Dashboard.tsx) 将它们与原生模型、会话状态组合。全部文案属于类型化中英文字典，其他语言使用语言服务英文回退。桌面详情位于图标下方，窄屏详情靠近底部。非模态卡片实时更新，分开标记本次状态的观察起点与实际检查时间，并可前往所属功能。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

[配套状态组件](../../atlas/atlas-dashboard/README.zh.md)定义另一侧的职责。

-----

<a id="model-experience"></a>
## 模型体验

### 实时状态读取

#### 模型看到的内容

状态栏通过 `atlasDashboard.checkModel(provider, model)` 读取供应商元数据，不发送会话内容。

#### Token 影响

状态检查不消耗推理 Token。

#### KV Cache 影响

状态检查对 KV 缓存无影响。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 后台活动统计其他运行中的会话、语义准备、实体分类和恢复操作。实体分类的多次模型调用按一个任务计数，暂停时保留进度和任务控制入口。
- 窗口可见时周期刷新，重新获得焦点或网络恢复时重新读取。不同窗口共用宿主的近期探测结果。
- 来源读取失败和正在检查分别显示。
- 插件依赖 Atlas bundle 已有功能页面。

<a id="dev-note"></a>
### 开发备注

无。
