// @vitest-environment jsdom
/** 配置要求有实际页面入口，指引不自动启用任何功能。 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { GuidePage } from '../src/client/Guide.tsx'
import { topics } from '../src/client/topics.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)
function fixture(language: 'en' | 'zh' = 'en') {
  const actions = { close: vi.fn(), open: vi.fn() }
  return { ...({} as GlobalStandardProps), ...actions, t: makeTranslate(language === 'en' ? en : zh) }
}

it('explains independent configuration and opens the exact page for every feature', () => {
  const props = fixture()
  render(<GuidePage {...props} />)
  const region = screen.getByRole('region', { name: en.title })
  expect(region.textContent).toContain('not a live readiness check')
  for (const topic of topics) {
    const title = en[`${topic.id}.title`]
    const heading = within(region).getByText(title, { exact: true })
    const details = heading.closest('details')!
    if (!details.open) fireEvent.click(details.querySelector('summary')!)
    fireEvent.click(within(details).getByRole('button', { name: `Open page for ${title}` }))
    expect(props.open).toHaveBeenLastCalledWith(topic.target)
  }
  expect(props.open).toHaveBeenCalledTimes(11)
  expect(region.textContent).toContain('deployment-calibrated admission threshold')
  expect(region.textContent).toContain('does not resume uploads automatically')
  expect(region.textContent).toContain('not credentials or external workspace files')
})

it('releases settings before a main-panel destination and keeps settings open for a settings destination', () => {
  const props = fixture('zh')
  const close = vi.fn()
  render(<GuidePage {...props} close={close} />)
  fireEvent.click(screen.getByRole('button', { name: `前往对应页面：${zh['chat.title']}` }))
  expect(close).not.toHaveBeenCalled()
  expect(props.open).toHaveBeenLastCalledWith({ kind: 'settings', id: 'models' })
  const details = screen.getByText(zh['knowledge.title'], { exact: true }).closest('details')!
  fireEvent.click(details.querySelector('summary')!)
  fireEvent.click(within(details).getByRole('button', { name: `前往对应页面：${zh['knowledge.title']}` }))
  expect(close).toHaveBeenCalledOnce()
  expect(props.open).toHaveBeenLastCalledWith({ kind: 'panel', id: 'atlas-memory' })
  expect(close.mock.invocationCallOrder[0]).toBeLessThan(props.open.mock.invocationCallOrder[1]!)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('records the setup requirements and verification copy in English and Chinese', async () => {
  const result = []
  for (const language of ['en', 'zh'] as const) {
    const props = fixture(language)
    const view = render(<GuidePage {...props} />)
    result.push({ language, headings: Array.from(view.container.querySelectorAll('h2, h3'), element => element.textContent),
      steps: Array.from(view.container.querySelectorAll('li'), element => element.textContent),
      topics: Array.from(view.container.querySelectorAll('details'), element => element.textContent),
      privacy: view.container.querySelector('section:last-child > p')?.textContent })
    view.unmount()
  }
  await expect(`${JSON.stringify(result, null, 2)}\n`).toMatchFileSnapshot('./expected/guide.expected.json')
})

it('lists portable backup and Jev review in both languages without offering unavailable settings navigation', async () => {
  const result = []
  for (const language of ['en', 'zh'] as const) {
    const props = fixture(language)
    const copy = language === 'en' ? en : zh
    const view = render(<GuidePage {...props} stockHost />)
    const details = (['stockBackup', 'stockDecisions'] as const).map((topic) => {
      const title = copy[`${topic}.title`]
      const fold = within(view.container).getByText(title, { exact: true }).closest('details')!
      fireEvent.click(fold.querySelector('summary')!)
      expect(fold.open).toBe(true)
      expect(within(fold).queryByRole('button')).toBeNull()
      return fold.textContent
    })
    expect(within(view.container).queryByText(copy['backup.title'], { exact: true })).toBeNull()
    expect(props.open).not.toHaveBeenCalled()
    result.push({ language, details })
    view.unmount()
  }
  await expect(`${JSON.stringify(result, null, 2)}\n`).toMatchFileSnapshot('./expected/guide.stock.expected.json')
})
