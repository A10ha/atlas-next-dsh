/**
 * Bot 图片预览沿用框架资源生命周期与标准弹窗。
 * @module
 */
import { Modal, IconLoadingOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BotPanelProps } from './Panel.tsx'
import type {} from './image-resource.ts'
import css from './Panel.module.css'

/**
 * 按用户点击读取一张原生附件，失败保留可读原因。
 * @param props 图片引用、框架资源钩子与关闭动作。
 * @returns 预览弹窗。
 */
export function BotImagePreview({ address, onClose, useResource, t }: Pick<BotPanelProps, 'useResource' | 't'> & {
  readonly address: string
  readonly onClose: () => void
}) {
  const image = useResource<'atlas-bot-image'>(address)
  return <Modal open title={image.value?.name || t('imagePreview')} closeLabel={t('close')} onClose={onClose}>
    <div className={css.imagePreview}>
      {image.status === 'loading' && <IconLoadingOutlineRegular className={css.spinner} size={24} aria-label={t('loading')} />}
      {(image.status === 'failed' || image.status === 'none') && <p role="alert" className={css.error}>{t('imageFailed')}{image.failure && <code className={css.errorCode}>{image.failure.code}</code>}</p>}
      {image.value && <img src={image.value.dataUrl} alt={image.value.name || t('imagePreview')} />}
    </div>
  </Modal>
}
