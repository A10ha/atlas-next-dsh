/** 使用共用菜单材质和键盘交互的单值选择控件。 @module */
import { useId, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import clsx from 'clsx'
import { Button } from './Button.tsx'
import { Menu } from './Menu.tsx'
import { IconChevronDownOutlineRegular } from './icons/index.tsx'
import css from './Select.module.css'

/** 调用方提供本地化选项；值与显示文字分离。 */
export interface SelectOption {
  readonly value: string
  readonly label: string
  readonly disabled?: boolean
}

/** 受控单选字段；required 参与原生表单校验，弹层使用 listbox 语义。 */
export interface SelectProps extends Omit<ComponentPropsWithoutRef<'button'>, 'value' | 'onChange' | 'children' | 'type'> {
  readonly value: string
  readonly options: readonly SelectOption[]
  readonly placeholder?: string
  readonly required?: boolean
  readonly name?: string
  /** 仅应用到已挂载弹层的局部样式，可约束长目录的滚动高度。 */
  readonly menuClassName?: string | undefined
  onChange(this: void, value: string): void
}

/**
 * 选择一个值，并在关闭后把焦点交回字段；弹层挂载到 body 以避开滚动容器裁切。
 * @param props 字段值、选项、名称和表单属性。
 * @returns 带统一箭头间距的选择字段。
 */
export function Select({ value, options, onChange, placeholder = '', required, name, disabled, className, menuClassName, ...props }: SelectProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const label = options.find(option => option.value === value)?.label ?? placeholder
  return <span className={clsx(css.field, className)}>
    <Menu open={open && !disabled} onClose={() => { setOpen(false) }} portal minWidthFromAnchor autoFocus
      className={css.menu} listClassName={menuClassName} listRole="listbox" listId={id} listLabel={props['aria-label']}
      selectedId={value} items={options.map(option => ({ id: option.value, label: option.label, disabled: option.disabled ?? false }))}
      onSelect={(next) => { onChange(next); setOpen(false) }}
      anchor={<Button {...props} ref={trigger} type="button" variant="outline" className={css.trigger}
        value={value} role="combobox" aria-haspopup="listbox" aria-expanded={open && !disabled} aria-controls={open ? id : undefined}
        aria-required={required} disabled={disabled} onClick={() => { setOpen(!open) }} onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setOpen(true) }
        }}><span className={css.value}>{label}</span><IconChevronDownOutlineRegular size={14} aria-hidden="true" /></Button>} />
    {(required || name !== undefined) && <input className={css.validation} tabIndex={-1} aria-hidden="true"
      name={name} value={value} required={required} disabled={disabled} onChange={() => {}}
      onInvalid={(event) => { event.preventDefault(); trigger.current?.focus(); setOpen(true) }} />}
  </span>
}
