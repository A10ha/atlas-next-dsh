// @vitest-environment jsdom
/** 详情跟随条目且保护其 Portal 菜单，关闭后释放监听。 */
import { useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AnchoredPanel } from '../src/AnchoredPanel.tsx'
import { Menu } from '../src/Menu.tsx'

afterEach(cleanup)

it('keeps nested portal actions open and dismisses only an outside pointer or local Escape', () => {
  const closed = vi.fn()
  const selected = vi.fn()
  function Host() {
    const anchor = useRef<HTMLButtonElement>(null)
    const [open, setOpen] = useState(true)
    const [menu, setMenu] = useState(false)
    return <><button ref={anchor}>Card</button>{open && <AnchoredPanel anchorRef={anchor} label="Details"
      onClose={() => { closed(); setOpen(false) }}>
      <Menu portal open={menu} onClose={() => { setMenu(false) }} items={[{ id: 'edit', label: 'Edit' }]}
        onSelect={() => { selected(); setMenu(false) }}
        anchor={<button onClick={() => { setMenu(true) }}>Actions</button>} />
    </AnchoredPanel>}</>
  }
  const view = render(<Host />)
  expect(document.activeElement).toBe(screen.getByRole('complementary'))
  fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
  const option = screen.getByRole('menuitem', { name: 'Edit' })
  fireEvent.pointerDown(option)
  fireEvent.click(option)
  expect(selected).toHaveBeenCalledOnce()
  expect(closed).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('complementary'), { key: 'Escape' })
  expect(closed).toHaveBeenCalledOnce()
  expect(screen.queryByRole('complementary')).toBeNull()
  view.unmount()
  fireEvent.pointerDown(document.body)
  expect(closed).toHaveBeenCalledOnce()
})

it('provides a visible viewport fallback for a newly saved item without a rendered anchor', () => {
  const closed = vi.fn()
  render(<AnchoredPanel anchorRef={{ current: null }} label="Saved material" onClose={closed}>Saved content</AnchoredPanel>)
  const panel = screen.getByRole('complementary', { name: 'Saved material' })
  expect(panel.style.visibility).not.toBe('hidden')
  expect(document.activeElement).toBe(panel)
  fireEvent.pointerDown(document.body)
  expect(closed).toHaveBeenCalledOnce()
})
