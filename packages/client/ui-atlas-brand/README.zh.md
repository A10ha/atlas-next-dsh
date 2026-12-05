---
description: "在原生 DSH Client 中显示 Atlas Next 名称和铜橙记忆种子标记。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-atlas-brand

[English](README.md) | 中文

## 概述

此可选插件在原生侧栏和空对话首页中显示 Atlas Next 名称和铜橙记忆种子标记。Atlas 配置档在功能开发期间禁用此插件，使用 DSH 品牌。本包只改变展示，不改变对话或模型请求。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

[Atlas bundle](../../bundle/atlas-app/README.zh.md) 保留此插件为禁用行。[设计档案](../../../atlas/branding/README.zh.md)保存已选 02E 图稿与源码快照。自定义组合可将它与原生 Client 本地化、渲染器和侧栏包一同挂载。它没有配置字段。

标记遵循宿主请求的尺寸，并在两种主题中保留铜橙配色。Client 语言切换使用现有本地化服务；产品名保持为 Atlas Next。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

浏览器[入口](src/client/index.ts)注册 `atlas.brand` 字典，并向侧栏标识、侧栏名称和对话首页标识插槽提供组件。[组件](src/client/Brand.tsx)渲染随包交付的 PNG 和本地化产品名。客户端素材加载器通过包的 `./assets/*` 导出提供图片。Cordis 副作用和插槽注册负责清理，卸载时移除组件及字典。Node 入口不提供 Host 行为。

</details>

-----

<a id="further-exploration"></a>
## 进一步阅读

以下页面说明原生呈现，以及选择此标识的组合。

- [侧栏](../ui-sidebar/README.zh.md)——品牌插槽声明和回退呈现。
- [对话](../ui-conversation/README.zh.md)——对话展示和首页品牌。
- [Atlas 应用 bundle](../../bundle/atlas-app/README.zh.md)——产品选用的插件。

-----

<a id="model-experience"></a>
## 模型体验

### 产品标识

#### 模型看到什么

`atlas.brand` 文本只在浏览器中展示，不向模型请求贡献工具、用户消息或系统指令。

#### Token 影响

渲染标识和名称不增加模型 token，也不发起提供方调用。

#### KV Cache 影响

品牌渲染和语言切换不改变提供方请求前缀。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

品牌呈现由 Client 和桌面分别负责。

- 保留的 02E 标记使用透明的 1024×1024 PNG 母版。[桌面端](../../../apps/desktop/README.zh.md)当前使用 DSH 应用图标、窗口标题和操作系统元数据；本插件不替换这些内容。
- 更换标识需使用另一个插件占用相应插槽；本包没有运行时图稿选择器。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
