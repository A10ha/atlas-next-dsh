/** 素材卡片只读取首张原生图片，正文摘要保留完整详情入口。 @module */
import { IconPinFillRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasNote } from '@deepseek-ai/dsh-atlas-workbench/types'
import { materialImagesAddress } from './material-images.ts'
import css from './Page.module.css'

/** 显示素材首图、清单完成数与置顶标记。
 * @param props 素材及框架资源读取。
 * @returns 不创建嵌套交互控件的卡片内容。
 */
export function MaterialCardPreview({ note, useResource, t }: { note: AtlasNote; t: TranslateNS<'atlas.workbench'> } & Pick<PropsRuntime<'atlas.memory.materials'>, 'useResource'>) {
  const visible = note.images?.filter(ref => note.text.includes(`atlas-image:${ref.attachmentId}`)).slice(0, 1) ?? []
  const image = useResource<'atlas-material-images'>(materialImagesAddress({ ...note, images: visible }))
  const source = image.value && Object.values(image.value.sources)[0]
  const tasks = [...note.text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '').matchAll(/^\s*[-*+] \[([ xX])\] /gm)]
  return <>
    {source && <img className={css.thumbnail} src={source} alt={note.title} loading="lazy" />}
    {(tasks.length > 0 || note.pinned) && <span className={css.cardMetadata}>
      {note.pinned && <span aria-label={t('pinned')}><IconPinFillRegular size={14} /></span>}
      {tasks.length > 0 && <span>{t('checklistProgress', { done: tasks.filter(task => task[1] !== ' ').length, total: tasks.length })}</span>}
    </span>}
  </>
}
