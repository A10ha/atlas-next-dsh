/** 配置中心的次要操作统一使用具名图标与全局提示。 @module */
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import clsx from 'clsx'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './ActionIcon.module.css'

/** 图标按钮保留原生按钮属性及本地化操作名称。 */
export type ActionIconProps = Omit<ComponentPropsWithoutRef<typeof Button>, 'children' | 'icon' | 'aria-label'> & {
  label: string
  children: ReactNode
}

/**
 * 为次要操作提供可访问名称、键盘焦点和不被容器裁切的提示。
 * @param props 本地化名称、图标与原生按钮属性。
 * @returns 共享按钮与 Tooltip。
 */
export function ActionIcon({ label, children, className, ...props }: ActionIconProps) {
  return <Tooltip label={label} side="bottom" delayMs={300} portal>
    <Button size="sm" {...props} className={clsx(css.button, className)} aria-label={label}>{children}</Button>
  </Tooltip>
}
