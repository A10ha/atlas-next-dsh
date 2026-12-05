/** 设置中的插件管理入口，复用现有管理面板。 @module */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

type Props = PropsRuntime<'settings.section'> & PropsLocale<'pluginManager'> & {
  readonly open: () => void
}

/** 打开插件管理并关闭设置。 @param props 设置壳与已本地化操作。 @returns 插件入口。 */
export function SettingsEntry({ t, open, close }: Props) {
  return <section>
    <h2>{t('extensionsSettings')}</h2>
    <Button onClick={() => { open(); close() }}>{t('openPlugins')}</Button>
  </section>
}
