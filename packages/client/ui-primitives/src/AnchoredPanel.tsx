/** 点击条目后跟随其位置的非模态详情面板。 @module */
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { useAnchoredPosition } from './useAnchoredPosition.ts'
import { isBehindModal } from './useModalLayer.ts'
import { focusWithoutRing } from './focus.ts'
import css from './AnchoredPanel.module.css'

/**
 * 将详情放在条目旁并限制在视口中；滚动和尺寸变化沿用共用定位。
 * @param props 条目引用、本地化名称、详情与关闭操作。
 * @returns 可滚动且不推动页面的详情面板。
 */
export function AnchoredPanel({ anchorRef, label, onClose, className, children, side = 'right', role }: {
  anchorRef: RefObject<HTMLElement | null>
  side?: 'right' | 'bottom'
  role?: 'dialog'
  label: string
  onClose(this: void): void
  className?: string | undefined
  children: ReactNode
}) {
  const panel = useRef<HTMLElement>(null)
  const entered = useRef(false)
  const ownedPointers = useRef(new WeakSet<Event>())
  const position = useAnchoredPosition({ open: true, anchorRef, panelRef: panel, side, gap: 8, margin: 12 })
  useLayoutEffect(() => {
    if (!entered.current && (position !== null || anchorRef.current === null)) {
      entered.current = true
      if (panel.current !== null) focusWithoutRing(panel.current, { preventScroll: true })
    }
  }, [position, anchorRef])
  useEffect(() => {
    const dismiss = (event: PointerEvent): void => {
      // React 的 Portal 子节点仍属于详情；菜单和确认框的点击不能先关闭其所有者。
      if (!ownedPointers.current.has(event) && event.target instanceof Node && !anchorRef.current?.contains(event.target)
        && !isBehindModal(panel.current)) onClose()
    }
    document.addEventListener('pointerdown', dismiss)
    return () => { document.removeEventListener('pointerdown', dismiss) }
  }, [anchorRef, onClose])
  return createPortal(<aside ref={panel} className={clsx(css.panel, className)} role={role} aria-label={label} tabIndex={-1}
    style={position ?? { insetInlineEnd: 12, top: 'max(12px, calc(var(--dsh-frame-overlay-top, 0px) + 20px))' }}
    onPointerDownCapture={(event) => { ownedPointers.current.add(event.nativeEvent) }}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !isBehindModal(panel.current)) { event.stopPropagation(); if (role === 'dialog') anchorRef.current?.focus({ preventScroll: true }); onClose() }
    }}>{children}</aside>, document.body)
}
