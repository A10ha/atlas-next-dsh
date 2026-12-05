/** Atlas 02E 记忆种子标记与产品名称。 */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import markUrl from './assets/atlas-mark.png'
import s from './brand.module.css'

type MarkProps = PropsRuntime<'sidebar.brand.mark'> & PropsLocale<'atlas.brand'>
type NameProps = PropsRuntime<'sidebar.brand.name'> & PropsLocale<'atlas.brand'>

/**
 * 显示保留铜橙切面的品牌标记，尺寸由宿主决定。
 * @param props - 插槽提供的尺寸和本地化。
 * @returns Atlas 图标。
 */
export function AtlasMark({ size }: MarkProps) {
  return <img className={s.mark} src={markUrl} width={size} height={size} alt="" aria-hidden draggable={false} />
}

/**
 * 显示本地化产品名称。
 * @param props - 插槽的本地化输入。
 * @returns Atlas 字标。
 */
export function AtlasName({ t }: NameProps) {
  return <span className={s.name}>{t('name')}</span>
}
