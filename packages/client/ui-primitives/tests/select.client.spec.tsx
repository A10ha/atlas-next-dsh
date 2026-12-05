// @vitest-environment jsdom
/** 自定义选择保留表单校验、键盘、禁用和弹层语义。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Select } from '../src/Select.tsx'

afterEach(cleanup)
const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Unavailable', disabled: true }]

it('opens the selected option, walks enabled rows, and restores focus after selection or Escape', async () => {
  function Field() {
    const [value, setValue] = useState('b')
    return <Select aria-label="Scope" value={value} onChange={setValue} options={options} />
  }
  render(<Field />)
  const trigger = screen.getByRole('combobox', { name: 'Scope' })
  fireEvent.click(trigger)
  expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Beta', selected: true }))
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Alpha' }))
  fireEvent.click(document.activeElement!)
  expect(trigger.textContent).toBe('Alpha')
  await waitFor(() => { expect(document.activeElement).toBe(trigger) })
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  expect(screen.getByRole('listbox').getAttribute('data-menu-material')).toBe('translucent')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(trigger)
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(document.querySelector('select')).toBeNull()
})

it('rejects a missing required value and serializes the selected value without a native select', () => {
  function Form() {
    const [value, setValue] = useState('')
    return <form aria-label="Memory"><Select aria-label="Scope" name="scope" required value={value}
      placeholder="Choose scope" onChange={setValue} options={options} /></form>
  }
  render(<Form />)
  const form = screen.getByRole<HTMLFormElement>('form')
  act(() => { expect(form.checkValidity()).toBe(false) })
  fireEvent.click(screen.getByRole('option', { name: 'Beta' }))
  expect(form.checkValidity()).toBe(true)
  expect(new FormData(form).get('scope')).toBe('b')
})

it('keeps disabled fields unavailable and dismisses an open list on an outside pointer', () => {
  const changed = vi.fn()
  const view = render(<Select aria-label="Scope" disabled value="a" options={options} onChange={changed} />)
  expect(screen.getByRole<HTMLButtonElement>('combobox').disabled).toBe(true)
  view.rerender(<Select aria-label="Scope" value="a" options={options} onChange={changed} />)
  fireEvent.click(screen.getByRole('combobox'))
  fireEvent.click(screen.getByRole('option', { name: 'Unavailable' }))
  expect(changed).not.toHaveBeenCalled()
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('listbox')).toBeNull()
})
