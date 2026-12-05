/** 独立插件面板复用统一管理页面。 @module */
import type { PropsRuntime, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './slot-contract.ts'

/** @param props 框架渲染能力。 @returns 原生插件配置页面。 */
export function PluginPanel({ renderFactorySlot }: PropsRuntime<'main'> & PropsRenderFactories) {
  return renderFactorySlot('plugins.manager', {})
}
