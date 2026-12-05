/** 配置中心弹窗复用全局浮层，并统一正文与字段排布。 @module */
import type { ComponentProps } from 'react'
import clsx from 'clsx'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './Page.module.css'

/** 配置弹窗保留全局关闭和操作行为，支持较宽的导入与资源表单。 */
type ConfigModalProps = Omit<Extract<ComponentProps<typeof Modal>, { headless?: false }>, 'className' | 'contentClassName'> & { wide?: boolean }

/**
 * 提供可滚动正文和固定底部操作，标题与关闭按钮由全局组件负责。
 * @param props 本地化标题、关闭操作、正文和底部操作。
 * @returns 统一排布的配置弹窗。
 */
export function ConfigModal({ wide = false, children, ...props }: ConfigModalProps) {
  return <Modal {...props} className={clsx(wide ? css.wideDialog : css.dialog)} contentClassName={clsx(css.dialogContent)}>
    <div className={css.dialogBody}>{children}</div>
  </Modal>
}
