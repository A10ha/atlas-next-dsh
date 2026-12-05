/** Atlas 品牌通过原生插槽随插件生命周期装配。 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { AtlasMark, AtlasName } from './Brand.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'atlas.brand': 'name'
  }
}

/** 所需浏览器服务。 */
export const inject = ['slots', 'locale']

/**
 * 注册品牌及本地化，卸载时自动释放所有贡献。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('atlas.brand', { en: { name: 'Atlas Next' }, zh: { name: 'Atlas Next' } }), 'atlas-brand: locale')
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({ name: 'conversation.hero.brand.mark', locale: 'atlas.brand' }, AtlasMark))
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark', locale: 'atlas.brand' }, AtlasMark))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', locale: 'atlas.brand' }, AtlasName))
}
