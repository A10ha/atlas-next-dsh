// @vitest-environment jsdom
/** 浮层子菜单保留父菜单，独立处理勾选、焦点和退出。 @module */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Menu, MenuItemButton } from '../src/Menu.tsx'

afterEach(cleanup)

function fixture() {
  const select = vi.fn()
  const opened = vi.fn()
  function Picker() {
    const [open, setOpen] = useState(true)
    const [selected, setSelected] = useState<string[]>([])
    return <Menu open={open} anchor={<button>Permissions</button>} onClose={() => { setOpen(false) }}>
      <MenuItemButton onSelect={opened} submenu={{ label: 'Review', selectedIds: selected,
        items: [{ id: 'write', label: 'Write files', role: 'menuitemcheckbox' }],
        onSelect: (id) => { select(id); setSelected([id]) } }}>Review</MenuItemButton>
    </Menu>
  }
  render(<Picker />)
  return { select, opened }
}

it('keeps the parent open when a portaled checkbox is selected and closes on an outside click', () => {
  const { select, opened } = fixture()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Review' }))
  const option = screen.getByRole('menuitemcheckbox', { name: 'Write files' })
  fireEvent.pointerDown(option)
  fireEvent.click(option)
  expect(select).toHaveBeenCalledExactlyOnceWith('write')
  expect(opened).toHaveBeenCalledOnce()
  expect(option.getAttribute('aria-checked')).toBe('true')
  expect(screen.getAllByRole('menu')).toHaveLength(2)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('menu')).toBeNull()
})

it('returns focus to the submenu trigger on Escape without closing or reopening the parent', () => {
  fixture()
  const trigger = screen.getByRole('menuitem', { name: 'Review' })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  const option = screen.getByRole('menuitemcheckbox', { name: 'Write files' })
  expect(document.activeElement).toBe(option)
  fireEvent.keyDown(option, { key: 'Escape' })
  expect(screen.getAllByRole('menu')).toHaveLength(1)
  expect(document.activeElement).toBe(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})
