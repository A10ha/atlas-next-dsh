/** 使用指引通过现有设置插槽挂载。 @module */
import type { Context } from '@deepseek-ai/cordis'
import { IconBookOpenOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { GuidePage, type GuideInjected } from './Guide.tsx'
import { en, zh, type GuideKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'atlas.guide': GuideKey }
}

/** 仅依赖展示与导航服务，不读取密钥或业务数据。 */
export const inject = ['slots', 'locale', 'layout']

/** 注册配置说明及明确的页面跳转，卸载时释放全部入口。
 * @param ctx 浏览器插件上下文。
 */
export function apply(ctx: Context): void { assemble(ctx, false) }

/**
 * 按原版已挂载的功能显示使用指引。
 * @param ctx 浏览器插件上下文。
 */
export function applyForStockHost(ctx: Context): void { assemble(ctx, true) }

function assemble(ctx: Context, stockHost: boolean): void {
  const locale = 'atlas.guide'
  ctx.effect(() => ctx.locale.register(locale, { en, zh }), 'atlas-guide: dictionaries')
  const actions: GuideInjected = {
    stockHost,
    open: (target) => {
      if (target.kind === 'settings') ctx.emit('settings/open', target.id)
      else ctx.layout.selectPanel(target.id as MainPanelId)
    },
  }
  const icon = { name: 'settings.section.icon', key: 'atlas-guide', id: 'atlas-guide' } as const
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register(icon, IconBookOpenOutlineMedium))
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'atlas-guide', order: 90,
    locale, label: () => ctx.locale.bind(locale)('title'), inject: () => actions }, GuidePage))
}
