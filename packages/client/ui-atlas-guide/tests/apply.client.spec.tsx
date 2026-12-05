// @vitest-environment jsdom
/** 实际客户端装配验证导航、设置模态释放和入口生命周期。 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { createClientTest, ClientRoster, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { loadPluginModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { WELCOME_NOTICE_ACK_FIELD, WELCOME_NOTICE_SETTINGS_NAMESPACE, WELCOME_NOTICE_VERSION } from '@deepseek-ai/dsh-client-ui-settings-models/src/onboarding-copy.ts'
import { apply as hostApply } from '../src/index.ts'

usePinnedBrowserLanguages('en-US')
let scrollIntoView: PropertyDescriptor | undefined
beforeEach(() => {
  scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  if (scrollIntoView === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  else Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView)
})
const guide = '@deepseek-ai/dsh-client-ui-atlas-guide'
const roster = ClientRoster.of([...webApp.rows, { name: guide, immediately: false,
  inject: ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-layout',
    '@deepseek-ai/dsh-client-ui-settings'] }])
beforeAll(async () => {
  const preload = roster.without(['@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-remote-access'])
  await Promise.all(preload.rows.map(row => loadPluginModules({ roster: preload.pick([row.name]) })))
}, 30_000)
const test = createClientTest({ roster }, { mount: true })

test('keeps the guide in Settings without a sidebar or main entry and removes it on unload', async ({ mock, start }) => {
  mock.unary('llm/listProviders', { ok: true, value: [] })
  mock.unary('llm/listConfigurableProviders', { ok: true, value: [] })
  mock.unary('schedule/catalog', { ok: true, value: [] })
  mock.unary('settings/describe', { ok: true, value: { writable: true, hasDocument: true, namespaces: [{ ns: WELCOME_NOTICE_SETTINGS_NAMESPACE,
    schema: {}, value: { [WELCOME_NOTICE_ACK_FIELD]: WELCOME_NOTICE_VERSION }, base: {}, user: {},
    autoGenerate: true, applies: 'live', secrets: [], revision: 1 }] } })
  const client = await start()
  await client.ctx.plugin({ apply: hostApply }).await()
  expect(client.ctx.slots.entries('sidebar.footer.action').some(entry => entry.options.id === 'atlas-guide')).toBe(false)
  expect(client.ctx.slots.entries('main').some(entry => entry.options.key === 'atlas-guide')).toBe(false)
  expect(screen.queryByRole('button', { name: 'Usage guide' })).toBeNull()
  await act(async () => { client.ctx.emit('settings/open', 'atlas-guide') })
  const settings = await screen.findByRole('dialog', { name: 'Settings' })
  fireEvent.click(within(settings).getByRole('button', { name: 'Usage guide' }))
  fireEvent.click(within(settings).getByRole('button', { name: 'Open page for Conversations and file tasks' }))
  fireEvent.click(within(settings).getByRole('button', { name: 'Usage guide' }))
  const page = within(settings).getByRole('region', { name: 'Usage guide' })
  const topic = within(page).getByText('Scheduled work', { exact: true }).closest('details')!
  fireEvent.click(topic.querySelector('summary')!)
  fireEvent.click(within(topic).getByRole('button', { name: 'Open page for Scheduled work' }))
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  expect(client.ctx.layout.panelInfo.getSnapshot().activePanelId).toBe('schedules')
  await act(async () => { await client.unload(guide) })
  expect(client.ctx.slots.entries('main').some(entry => entry.options.key === 'atlas-guide')).toBe(false)
  expect(client.ctx.slots.entries('sidebar.footer.action').some(entry => entry.options.id === 'atlas-guide')).toBe(false)
  expect(client.ctx.slots.entries('settings.section').some(entry => entry.options.id === 'atlas-guide')).toBe(false)
  expect(client.ctx.slots.entries('settings.section.icon').some(entry => entry.options.key === 'atlas-guide')).toBe(false)
}, 30_000)
