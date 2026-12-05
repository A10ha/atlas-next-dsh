// @vitest-environment jsdom
/** 学习方式只发出显式选择，暂停与来源授权分开。 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { LearningStrategy } from '../src/client/LearningStrategy.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)

it('offers three explicit learning modes without choosing one on mount', () => {
  const onMode = vi.fn()
  const onPaused = vi.fn()
  render(<LearningStrategy mode="manual" paused={false} disabled={false} onMode={onMode} onPaused={onPaused} t={makeTranslate(zh)} />)
  expect(onMode).not.toHaveBeenCalled()
  expect(onPaused).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: zh['learning.pause'] })).toBeNull()
  fireEvent.click(screen.getByRole('combobox', { name: zh['learning.mode'] }))
  fireEvent.click(screen.getByRole('option', { name: zh['learning.mode.automatic'] }))
  expect(onMode).toHaveBeenCalledWith('automatic')
  expect(onPaused).not.toHaveBeenCalled()
})

it('keeps the saved mode visible while offering a separate resume action', () => {
  const onPaused = vi.fn()
  render(<LearningStrategy mode="review" paused disabled={false} onMode={vi.fn()} onPaused={onPaused} t={makeTranslate(en)} />)
  expect(screen.getByRole('status').textContent).toBe(en['learning.paused'])
  expect(screen.getByText(en['learning.mode.review'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['learning.resume'] }))
  expect(onPaused).toHaveBeenCalledWith(false)
})

it('prevents changes while the owning settings are unavailable or saving', () => {
  const onMode = vi.fn()
  const onPaused = vi.fn()
  render(<LearningStrategy mode="automatic" paused={false} disabled onMode={onMode} onPaused={onPaused} t={makeTranslate(en)} />)
  expect(screen.getByRole('combobox', { name: en['learning.mode'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en['learning.pause'] }))
  expect(onMode).not.toHaveBeenCalled()
  expect(onPaused).not.toHaveBeenCalled()
})
