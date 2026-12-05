---
description: "在 Atlas 中明确选择隔离的浏览器工作模式，不接管个人浏览器会话。"
kind: "package-reference"
---

# @deepseek-ai/dsh-atlas-browser

[English](README.md) | 中文

## 概述

选择浏览器预设，通过原生 Playwright 工具检查页面并操作独立 Chromium。普通对话与后台任务不启动浏览器连接。浏览器会话在轮次间保留自己的状态；切出模式会关闭连接，重新选择从全新状态开始。截图和页面结果使用原生会话展示与附件。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在已提供原生预设注册表、Agent、工具、系统提示词和工作目录的应用中，与 Atlas 角色服务一起挂载本插件，并在原有选择器中选择内置 `browser` 模式。资格同时要求实际预设归属与 Atlas 角色所有者的内置来源核对；仅有 Session 头部字段或同名用户角色不能获得访问权限。

```yaml
- name: '@deepseek-ai/dsh-browser-use'
- name: '@deepseek-ai/dsh-atlas-browser'
  config:
    headless: true
```

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `headless` | `true` | 隐藏隔离 Chromium 的窗口 |
| `executablePath` | 上游发现 | 可选 Chromium 可执行文件 |
| `toolCallTimeoutMs` | MCP 客户端默认值 | 可选单次调用超时，单位毫秒 |

在第一轮开始前选择浏览器预设。原生预设只允许空白 Session 切换；开始轮次后需要其他模式时，新建对应会话。释放会话或卸载插件会等待服务器关闭，恢复会话取得全新浏览器状态。本插件不提供个人浏览器接管选项。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

[入口](src/index.ts)读取原生注册表中的实际预设归属，并将选择传给现有 Playwright 启动器。共享运行时持有独立 MCP 客户端、操作队列、取消和等待释放，不另建浏览器服务、标签注册表、权限钩子或会话日志。

独立 bundle 可向此入口传入宿主的 MCP 挂载与作用域工具发现。宿主适配在原生预设选择提交前等待浏览器装配完成。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [预设注册表](../../preset/agent-preset-registry/README.zh.md)——选择与保留的组合。
- [Playwright 提供方](../../experimental/browser-use-playwright-mcp/README.zh.md)——Chromium 发现与上游工具。
- [浏览器运行时](../../experimental/browser-use-runtime/README.zh.md)——逐 Session 所有权与释放。

-----

<a id="model-experience"></a>
## 模型体验

### 浏览器工具与截图

#### 模型看到什么

仅获准的浏览器 Session 能获得原生 `mcp__playwright-mcp__*` 工具和服务器指导。调用及结果通过原生工具流程，截图需要原生附件存储及支持图片的模型。非浏览器 Session 不能使用其他 Session 的连接，继承的资源请求也执行同一限制。

#### Token 影响

所选会话增加上游工具目录和浏览器结果；普通会话与后台任务不增加浏览器工具定义或指导。

#### KV Cache 影响

所选预设通过原生选择流程改变可用工具目录。连接未变时复用其目录，工具结果正常追加。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

此模式保留原生实验提供方的限制。

- 宿主必须有可用 Chromium；启动失败通过原生 Session 激活流程报告。
- 浏览器状态、Cookie 和页面不持久化，恢复对话不会还原这些内容。
- 取消不能撤销已交付给网站的导航、点击或提交。
- 观察使用原生工具结果和截图，不增加实时投屏或个人浏览器远程接管。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
