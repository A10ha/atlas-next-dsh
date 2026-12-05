// @vitest-environment jsdom
import { act, fireEvent, waitFor, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as Resources from '@deepseek-ai/dsh-client-resources/client'
import type { ChannelCatalog, ChannelNode, ChannelNodeId, ChannelNodePut, ChannelCredentialsPut, ChannelDeliveryId, ChannelDelivery } from '@deepseek-ai/dsh-atlas-channels/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Context } from '@deepseek-ai/cordis'
import * as Plugin from '../src/client/index.ts'
import { en } from '../src/client/locales.ts'

const runtimes: SlotTestRuntime[] = []
afterEach(async () => { for (const runtime of runtimes.splice(0)) await runtime.dispose() })
const id = 'client-bot' as ChannelNodeId
const sessionId = 'channel-client-session' as SessionId
const nativePermissionName = 'Native workspace permission'
const node: ChannelNode = { id, name: 'Configured Bot', platform: 'qq_official', enabled: true, autostart: false, desired: 'running', transport: 'native', cwd: '/synthetic', agentPreset: 'standard', permissionPreset: 'workspace-write', provider: 'fixture', model: 'controlled', persona: '', toolAllow: [], apiOrigin: 'https://api.sgroup.qq.com', tokenOrigin: 'https://bots.qq.com', appId: 'synthetic', publicKey: '', receiveId: '', maxInflight: 4, revision: 1 }
const empty: ChannelCatalog = {
  nodes: [], routes: [], bindings: [], deliveries: [], statuses: [], authorizations: [], credentialPresence: {}, sessionIds: [],
}

async function bench(initial: ChannelCatalog) {
  const runtime = await SlotTestRuntime.create(); runtimes.push(runtime)
  let catalog = structuredClone(initial)
  const listeners = new Set<() => void>()
  const carried = <T,>(value: T) => Promise.resolve({ ok: true as const, value })
  const committed = () => carried({ ok: true, code: 'committed' })
  const remote = {
    catalog: vi.fn(async () => ({ ok: true as const, value: catalog })),
    followCatalog: async function * (signal: AbortSignal) {
      yield catalog
      while (!signal.aborted) {
        await new Promise<void>((resolve) => {
          const done = (): void => { listeners.delete(done); signal.removeEventListener('abort', done); resolve() }
          listeners.add(done); signal.addEventListener('abort', done, { once: true })
          if (signal.aborted) done()
        })
        if (!signal.aborted) yield catalog
      }
    },
    putNode: vi.fn(async (request: ChannelNodePut) => {
      catalog = { ...catalog, nodes: [{ ...request.node, revision: 1 }] }
      return committed()
    }),
    deleteNode: vi.fn(committed), control: vi.fn(committed), testConnection: vi.fn(committed),
    putCredentials: vi.fn(async (_request: ChannelCredentialsPut) => committed()),
    putRoute: vi.fn(committed), deleteRoute: vi.fn(committed), takeover: vi.fn(committed),
    clearHistory: vi.fn(committed), cancel: vi.fn(committed),
    startAuthorization: vi.fn(committed), cancelAuthorization: vi.fn(committed), submitAuthorizationCode: vi.fn(committed),
    imagePreview: vi.fn((_id: ChannelDeliveryId, _kind: 'incoming' | 'reply', _index: number, _signal: AbortSignal) =>
      carried({ dataUrl: 'data:image/png;base64,c3ludGhldGlj', name: 'image.png' })),
  }
  const streams: AbortController[] = []
  runtime.remote.provideNamespaces({ atlasChannels: remote,
    session: { modelCatalog: () => carried({ default: { provider: '', model: '' }, routableProviders: ['fixture'], groups: [{ id: 'fixture', name: 'Fixture', models: [{ id: 'controlled', name: 'Controlled' }] }], failures: [] }) },
    agentPresets: { list: () => carried({ presets: [{ id: 'standard', name: 'Standard', isDefault: true }] }) },
    permissionPresets: { catalog: () => carried({ options: [{ value: 'workspace-write', name: 'Workspace write' }, { value: 'read-only', name: 'Read only' }], defaultOptions: [], defaultPreset: 'workspace-write' }) },
    $stream: (options: { open: (signal: AbortSignal) => AsyncIterable<ChannelCatalog> }) => {
      const controller = new AbortController(); streams.push(controller)
      return { signal: controller.signal, dispose: async () => { controller.abort() },
        async * [Symbol.asyncIterator]() { for await (const value of options.open(controller.signal)) yield { value, accept: () => {} } },
      }
    },
  })
  const locale = new LocaleRuntime(runtime.ctx); locale.setLocale('en'); runtime.ctx.provide('locale', locale); runtime.slots.installLocale(locale)
  locale.register('permission.access', 'en', { 'preset.workspaceWrite': nativePermissionName })
  const open = vi.fn()
  const search = vi.fn<Context['uiWorkspace']['openMessageSearch']>()
  runtime.ctx.provide('uiWorkspace', { openSession: open, openMessageSearch: search, registerSessionGroup: () => () => {} })
  runtime.ctx.provide('uiConversation', { userSources: { register: () => () => {} } })
  await runtime.declare({ main: { kind: 'keyed', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' }, 'shell.overlay': { kind: 'list', scope: 'root' } })
  await runtime.mount(Resources)
  const plugin = await runtime.mount(Plugin)
  const view = runtime.renderSlot('main', {}, { entryKey: 'atlas-channels' })
  await waitFor(() => { expect(remote.catalog).toHaveBeenCalled() })
  return { runtime, plugin, view: view.view, remote, open, search, streams,
    publish: async (next: ChannelCatalog) => {
      await act(async () => { catalog = next; for (const listener of [...listeners]) listener() })
    },
  }
}

async function choose(label: string, option: string): Promise<void> {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

function delivery(status: ChannelDelivery['status'], index: number): ChannelDelivery {
  return { id: `delivery-${index}` as ChannelDeliveryId, nodeId: id, incoming: { messageId: `message-${index}`, conversation: 'user', sender: 'sender', text: `Input ${index}`, scene: 'private', target: 'user', contextToken: '' }, bindingKey: 'binding', sessionId, status, response: '', receipt: '', error: '', createdAt: index + 1, updatedAt: index + 1 }
}

function binding(index: number): ChannelCatalog['bindings'][number] {
  return { key: `binding-${index}`, sourceNodeId: id, targetNodeId: id, conversation: `Conversation ${index}`, sessionId, mode: 'bot' }
}

describe('Atlas Bot manager', () => {
  it('saves global scope without a project and keeps permissions read-only when reopening', async () => {
    const test = await bench(empty)
    fireEvent.click(test.view.getByRole('button', { name: en['platform.weixin_oc'] }))
    fireEvent.change(test.view.getByLabelText(en.name), { target: { value: 'Global Bot' } })
    await choose(en.cwd, en.globalWorkspace)
    expect(test.view.getByText(en.globalWorkspaceHint)).toBeTruthy()
    expect(test.view.getByRole('combobox', { name: en.permission }).hasAttribute('disabled')).toBe(true)
    await choose(en.model, 'Fixture / Controlled')
    await choose(en.preset, 'Standard')
    fireEvent.click(test.view.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(test.remote.putNode).toHaveBeenCalledOnce() })
    expect(test.remote.putNode.mock.calls[0]?.[0].node).toMatchObject({ globalWorkspace: true, cwd: '', permissionPreset: 'read-only' })
    fireEvent.click(await test.view.findByRole('button', { name: en.configuration }))
    expect(test.view.getByRole('combobox', { name: en.cwd }).textContent).toBe(en.globalWorkspace)
    fireEvent.click(test.view.getByRole('button', { name: en.customPath }))
    fireEvent.change(test.view.getByLabelText(en.cwd), { target: { value: '/another-project' } })
    expect(test.view.getByRole('combobox', { name: en.permission }).hasAttribute('disabled')).toBe(false)
    await choose(en.permission, nativePermissionName)
    fireEvent.click(test.view.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(test.remote.putNode).toHaveBeenCalledTimes(2) })
    expect(test.remote.putNode.mock.calls[1]?.[0].node).toMatchObject({ globalWorkspace: false, cwd: '/another-project', permissionPreset: 'workspace-write' })
  })

  it('chooses native directories, saves stopped and releases the live catalog on unload', async () => {
    const test = await bench(empty)
    fireEvent.click(test.view.getByRole('button', { name: en['platform.weixin_oc'] }))
    fireEvent.change(test.view.getByLabelText(en.name), { target: { value: 'New Bot' } })
    fireEvent.click(test.view.getByRole('button', { name: en.customPath }))
    fireEvent.change(test.view.getByLabelText(en.cwd), { target: { value: '/synthetic' } })
    await choose(en.model, 'Fixture / Controlled')
    await choose(en.preset, 'Standard')
    await choose(en.permission, nativePermissionName)
    fireEvent.click(test.view.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(test.remote.putNode).toHaveBeenCalledOnce() })
    expect(test.remote.putNode.mock.calls[0]?.[0]).toMatchObject({ ifRevision: null, node: { name: 'New Bot', platform: 'weixin_oc', cwd: '/synthetic', provider: 'fixture', model: 'controlled', desired: 'stopped', agentPreset: 'standard', permissionPreset: 'workspace-write' } })
    expect(test.remote.control).not.toHaveBeenCalled()
    await test.plugin.dispose()
    expect(test.streams.every(stream => stream.signal.aborted)).toBe(true)
    expect(test.runtime.ctx.slots.entries('main')).toHaveLength(0)
    expect(test.runtime.ctx.slots.entries('sidebar.panellist')).toHaveLength(0)
    expect(test.runtime.ctx.slots.entries('shell.overlay')).toHaveLength(0)
  })

  it('counts every retained status and drives native conversations, takeover and cancellation', async () => {
    const statuses = ['delivered', 'running', 'failed', 'unknown', 'desktop', 'cancelled'] as const
    const deliveries = statuses.map((status, index) => ({
      ...delivery(status, index), error: status === 'failed' ? 'agent-turn-not-completed' : '',
    }))
    const test = await bench({ ...empty, nodes: [node], bindings: [{ key: 'binding', sourceNodeId: id, targetNodeId: id, conversation: 'user', sessionId, mode: 'bot' }], deliveries })
    await waitFor(() => { expect(test.view.getByText('6 retained records')).toBeTruthy() })
    expect(test.view.getByText('synthetic', { exact: true })).toBeTruthy()
    await test.runtime.workspaces.update((draft) => {
      draft.items = [{
        workspaceId: 'native-workspace' as (typeof draft.items)[number]['workspaceId'], title: 'Bot review project', path: '/synthetic',
        sessionIds: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      }]
    })
    expect(test.view.getByText('Bot review project', { exact: true })).toBeTruthy()
    await waitFor(() => { expect(test.view.getByText('Fixture / Controlled', { exact: true })).toBeTruthy() })
    expect(test.view.getByText('Standard', { exact: true })).toBeTruthy()
    fireEvent.click(test.view.getByRole('button', { name: en.viewConfiguration }))
    for (const label of ['Bot review project', 'Fixture / Controlled', 'Standard', nativePermissionName]) {
      expect(test.view.getByText(label)).toBeTruthy()
    }
    expect(test.view.queryByText('/synthetic')).toBeNull()
    fireEvent.click(test.view.getByRole('tab', { name: en.overview }))
    expect(test.view.getAllByRole('button', { name: 'Other · 2' })).toHaveLength(2)
    fireEvent.click(test.view.getAllByRole('button', { name: 'Unknown · 1' })[0]!)
    expect(test.view.getByText(en['delivery.unknown'])).toBeTruthy()
    expect(test.view.queryByText('Input 3')).toBeNull()
    expect(test.view.queryByText('Input 0')).toBeNull()
    fireEvent.click(test.view.getByRole('button', { name: en.allRecords }))
    expect(test.view.getByText(en['error.agent-turn-not-completed'])).toBeTruthy()
    expect(test.view.queryByText(en.error)).toBeNull()
    fireEvent.click(test.view.getByRole('button', { name: en.conversationActions.replace('{name}', 'user') }))
    fireEvent.click(await screen.findByRole('menuitem', { name: en.desktop }))
    await waitFor(() => { expect(test.remote.takeover).toHaveBeenCalledWith('binding', 'desktop') })
    await waitFor(() => {
      const cancelButton = test.view.getByRole('button', { name: en.cancel })
      expect(cancelButton instanceof HTMLButtonElement && !cancelButton.disabled).toBe(true)
    })
    fireEvent.click(test.view.getByRole('button', { name: en.cancel }))
    await waitFor(() => { expect(test.remote.cancel).toHaveBeenCalledWith('delivery-1') })
    fireEvent.click(test.view.getByRole('button', { name: en.openNamed.replace('{name}', 'user') }))
    expect(test.open).toHaveBeenCalledWith(sessionId)
  })

  it('keeps saved secrets hidden and confirms destructive actions', async () => {
    const test = await bench({ ...empty, nodes: [node], credentialPresence: { [id]: { secret: true } } })
    fireEvent.click(await test.view.findByRole('tab', { name: en.configuration }))
    const secret = test.view.getByLabelText(en.secret) as HTMLInputElement
    expect(secret.value).toBe('')
    expect(secret.placeholder).toBe(en.credentialSaved)
    fireEvent.change(secret, { target: { value: 'synthetic-secret' } })
    fireEvent.click(test.view.getByRole('button', { name: en.saveCredentials }))
    await waitFor(() => { expect(test.remote.putCredentials).toHaveBeenCalledWith({ nodeId: id, values: { secret: 'synthetic-secret' }, remove: [] }) })
    await waitFor(() => { expect(secret.value).toBe('') })
    fireEvent.click(test.view.getByRole('button', { name: en.delete }))
    expect(test.remote.deleteNode).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: en.keep }).at(-1)!)
    expect(test.remote.deleteNode).not.toHaveBeenCalled()
    fireEvent.click(test.view.getByRole('button', { name: en.delete }))
    fireEvent.click(screen.getByRole('button', { name: en.confirm }))
    await waitFor(() => { expect(test.remote.deleteNode).toHaveBeenCalledExactlyOnceWith(id) })
  })

  it('offers Start when the connection stopped despite a saved running intent', async () => {
    const stopped: ChannelCatalog['statuses'][number] = {
      id, state: 'stopped', connected: false, inflight: 0, error: '', callbackPath: '', abpPath: '',
    }
    const test = await bench({ ...empty, nodes: [node], statuses: [stopped] })
    expect(await test.view.findAllByText(en['state.stopped'])).toHaveLength(2)
    expect(test.view.queryByRole('button', { name: en.stop })).toBeNull()
    expect(test.view.queryByRole('button', { name: en.pause })).toBeNull()
    fireEvent.click(test.view.getByRole('button', { name: en.start }))
    await waitFor(() => { expect(test.remote.control).toHaveBeenCalledWith(id, 'running') })

    await test.publish({ ...empty, nodes: [node], statuses: [{ ...stopped, state: 'connecting' }] })
    expect(test.view.getAllByText(en['state.connecting'])).toHaveLength(2)
    expect(test.view.getByRole('button', { name: en.stop })).toBeTruthy()
    expect(test.view.queryByRole('button', { name: en.start })).toBeNull()

    const paused: ChannelNode = { ...node, desired: 'paused' }
    await test.publish({ ...empty, nodes: [paused], statuses: [{ ...stopped, state: 'ready', connected: true }] })
    expect(test.view.getAllByText(en['state.paused'])).toHaveLength(2)
    expect(test.view.getByRole('button', { name: en.resume })).toBeTruthy()
    await test.publish({ ...empty, nodes: [paused], statuses: [{ ...stopped, state: 'waiting-auth' }] })
    expect(test.view.getAllByText(en['state.waiting-auth'])).toHaveLength(2)
  })

  it('keeps saved dropdown values while editing and saves the enabled switch', async () => {
    const test = await bench({ ...empty, nodes: [node] })
    expect(test.view.queryByRole('button', { name: en.configuration })).toBeNull()
    fireEvent.click(await test.view.findByRole('tab', { name: en.configuration }))
    expect(test.view.getAllByRole('button', { name: en.configuration })).toHaveLength(1)
    fireEvent.click(test.view.getByRole('button', { name: en.configuration }))
    await waitFor(() => { expect(test.view.getByRole('combobox', { name: en.model }).textContent).toBe('Fixture / Controlled') })
    expect(test.view.getByRole('combobox', { name: en.model }).getAttribute('value')).toBe(JSON.stringify(['fixture', 'controlled']))
    expect(test.view.getByRole('combobox', { name: en.cwd }).getAttribute('value')).toBe('/synthetic')
    expect(test.view.getByRole('combobox', { name: en.preset }).textContent).toBe('Standard')
    expect(test.view.getByRole('combobox', { name: en.preset }).getAttribute('value')).toBe('standard')
    expect(test.view.getByRole('combobox', { name: en.permission }).textContent).toBe(nativePermissionName)
    expect(test.view.getByRole('combobox', { name: en.permission }).getAttribute('value')).toBe('workspace-write')
    fireEvent.click(test.view.getByRole('switch', { name: en.enabled }))
    expect(test.view.getByRole('switch', { name: en.enabled }).getAttribute('aria-checked')).toBe('false')
    expect(test.view.getAllByRole('switch')).toHaveLength(1)
    fireEvent.click(test.view.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(test.remote.putNode).toHaveBeenCalledWith({
      ifRevision: node.revision, node: { ...node, enabled: false },
    }) })
  })

  it('updates QR, verification and actionable authorization errors from the live catalog', async () => {
    const weixin: ChannelNode = { ...node, platform: 'weixin_oc', desired: 'stopped' }
    const test = await bench({ ...empty, nodes: [weixin] })
    fireEvent.click(await test.view.findByRole('tab', { name: en.configuration }))
    fireEvent.click(test.view.getByRole('button', { name: en.authorize }))
    await waitFor(() => { expect(test.remote.startAuthorization).toHaveBeenCalledWith(id) })
    await test.publish({ ...empty, nodes: [weixin], authorizations: [{ nodeId: id, status: 'waiting-code', qrCodeUrl: 'synthetic-qr', qrCodeDataUrl: 'data:image/png;base64,c3ludGhldGlj', expiresAt: 2000000000000, error: '' }] })
    expect(test.view.getByRole('img', { name: en.qrLabel })).toBeTruthy()
    fireEvent.change(test.view.getByLabelText(en.code), { target: { value: '123456' } })
    fireEvent.click(test.view.getByRole('button', { name: en.submitCode }))
    await waitFor(() => { expect(test.remote.submitAuthorizationCode).toHaveBeenCalledWith(id, '123456') })
    await test.publish({ ...empty, nodes: [weixin], authorizations: [{ nodeId: id, status: 'error', qrCodeUrl: '', qrCodeDataUrl: '', expiresAt: 0, error: 'authorization-existing-binding' }] })
    expect(test.view.queryByRole('img', { name: en.qrLabel })).toBeNull()
    expect(test.view.getByText(en['error.authorization-existing-binding'])).toBeTruthy()
  })

  it('paginates bindings and retained deliveries independently with 20 or 50 rows', async () => {
    const test = await bench({ ...empty, nodes: [node],
      bindings: Array.from({ length: 45 }, (_value, index) => binding(index)),
      deliveries: Array.from({ length: 65 }, (_value, index) => delivery('delivered', index)),
    })
    fireEvent.click(await test.view.findByRole('tab', { name: en.sessions }))
    const conversations = test.view.getByRole('region', { name: en.identities })
    const history = test.view.getByRole('region', { name: en.history })
    expect(within(conversations).getAllByRole('article')).toHaveLength(20)
    expect(within(history).getAllByRole('article')).toHaveLength(20)
    fireEvent.click(within(conversations).getByRole('button', { name: en.nextPage }))
    expect(within(conversations).getByText('Conversation 20')).toBeTruthy()
    expect(history.querySelector('[data-delivery-id="delivery-64"]')).toBeTruthy()
    await choose(en.pageSizeFor.replace('{name}', en.identities), '50 / page')
    expect(within(conversations).getAllByRole('article')).toHaveLength(45)
    expect(within(history).getAllByRole('article')).toHaveLength(20)
    fireEvent.click(within(history).getByRole('button', { name: en.nextPage }))
    expect(history.querySelector('[data-delivery-id="delivery-44"]')).toBeTruthy()
    expect(within(conversations).getByText('Conversation 0')).toBeTruthy()
    await choose(en.pageSizeFor.replace('{name}', en.history), '50 / page')
    expect(within(history).getAllByRole('article')).toHaveLength(50)
    expect(history.querySelector('[data-delivery-id="delivery-64"]')).toBeTruthy()
  })

  it('keeps older pages stable through catalog refreshes, arrivals and retention changes', async () => {
    const initial: ChannelCatalog = { ...empty, nodes: [node],
      bindings: Array.from({ length: 26 }, (_value, index) => binding(index)),
      deliveries: Array.from({ length: 40 }, (_value, index) => delivery('delivered', index)),
    }
    const test = await bench(initial)
    fireEvent.click(await test.view.findByRole('tab', { name: en.sessions }))
    const conversations = test.view.getByRole('region', { name: en.identities })
    const history = test.view.getByRole('region', { name: en.history })
    fireEvent.click(within(conversations).getByRole('button', { name: en.nextPage }))
    fireEvent.click(within(history).getByRole('button', { name: en.nextPage }))
    const ids = () => [...history.querySelectorAll('[data-delivery-id]')].map(element => element.getAttribute('data-delivery-id'))
    const before = ids()
    await test.publish(structuredClone(initial))
    expect(test.view.queryByText(en.listUpdated)).toBeNull()
    await test.publish({ ...initial, bindings: initial.bindings.map(item =>
      item.key === 'binding-20' ? { ...item, mode: 'desktop' } : item) })
    expect(within(conversations).getByText(en.listUpdated)).toBeTruthy()
    expect(within(conversations).queryByText(en.manual)).toBeNull()
    await test.publish(structuredClone(initial))
    expect(test.view.queryByText(en.listUpdated)).toBeNull()
    const changed = { ...initial, bindings: [...initial.bindings, binding(26)], deliveries: [...initial.deliveries, delivery('delivered', 40)] }
    await test.publish(changed)
    expect(ids()).toEqual(before)
    expect(within(conversations).getAllByRole('article')).toHaveLength(6)
    expect(within(history).getByText(en.listUpdated)).toBeTruthy()
    expect(within(conversations).getByText(en.listUpdated)).toBeTruthy()
    await test.publish({ ...changed, deliveries: [...initial.deliveries.slice(10), delivery('delivered', 40)] })
    expect(ids()).toEqual(before)
    fireEvent.click(within(history).getByRole('button', { name: en.refresh }))
    expect(history.querySelector('[data-delivery-id="delivery-40"]')).toBeTruthy()
    expect(within(history).queryByText(en.listUpdated)).toBeNull()
    expect(within(conversations).getByText('Conversation 20')).toBeTruthy()
    fireEvent.click(within(conversations).getByRole('button', { name: en.refresh }))
    expect(within(conversations).getByText('Conversation 0')).toBeTruthy()
    expect(within(conversations).queryByText(en.listUpdated)).toBeNull()
    await test.publish({ ...changed, deliveries: [...changed.deliveries, delivery('delivered', 41)] })
    expect(history.querySelector('[data-delivery-id="delivery-41"]')).toBeTruthy()
    expect(within(history).queryByText(en.listUpdated)).toBeNull()
  })

  it('resets pages for status filters and Bots and opens the shared search with evidenced sessions', async () => {
    const other = { ...node, id: 'other-bot' as ChannelNodeId, name: 'Other Bot' }
    const linked = 'retained-linked-session' as SessionId
    const unrelated = 'unrelated-session' as SessionId
    const deliveries = Array.from({ length: 60 }, (_value, index) => delivery(index % 2 === 0 ? 'delivered' : 'unknown', index))
    deliveries[0] = { ...delivery('delivered', 0), sessionId: linked }
    const test = await bench({ ...empty, nodes: [node, other], bindings: [binding(0)], sessionIds: [unrelated],
      deliveries: [...deliveries, ...Array.from({ length: 21 }, (_value, index) => ({
        ...delivery('delivered', 100 + index), nodeId: other.id, sessionId: unrelated,
      }))],
    })
    fireEvent.click(await test.view.findByRole('tab', { name: en.sessions }))
    let history = test.view.getByRole('region', { name: en.history })
    fireEvent.click(within(history).getByRole('button', { name: en.nextPage }))
    fireEvent.click(test.view.getByRole('tab', { name: en.overview }))
    fireEvent.click(test.view.getAllByRole('button', { name: 'Unknown · 30' })[0]!)
    history = test.view.getByRole('region', { name: en.history })
    expect(within(history).getAllByRole('article')).toHaveLength(20)
    expect(history.querySelector('[data-delivery-id="delivery-59"]')).toBeTruthy()
    fireEvent.click(within(history).getByRole('button', { name: en.nextPage }))
    expect(within(history).getAllByRole('article')).toHaveLength(10)
    fireEvent.click(test.view.getByRole('button', { name: en.allRecords }))
    history = test.view.getByRole('region', { name: en.history })
    expect(history.querySelector('[data-delivery-id="delivery-59"]')).toBeTruthy()
    expect(within(history).getAllByRole('article')).toHaveLength(20)
    fireEvent.click(test.view.getByRole('button', { name: en.searchMessages }))
    expect(test.search).toHaveBeenCalledOnce()
    expect(new Set(test.search.mock.calls[0]?.[0]?.sessionIds)).toEqual(new Set([sessionId, linked]))
    fireEvent.click(within(history).getByRole('button', { name: en.nextPage }))
    fireEvent.click(test.view.getByRole('button', { name: /Other Bot/ }))
    fireEvent.click(test.view.getByRole('tab', { name: en.sessions }))
    history = test.view.getByRole('region', { name: en.history })
    expect(history.querySelector('[data-delivery-id="delivery-120"]')).toBeTruthy()
    expect(within(history).getAllByRole('article')).toHaveLength(20)
  })

  it('loads images only on request and preserves each partial reply outcome', async () => {
    const message = delivery('unknown', 0)
    message.response = 'Reply body remains in the native conversation'
    const attachment: NonNullable<ChannelDelivery['incoming']['images']>[number] = {
      attachmentId: 'synthetic-image' as NonNullable<ChannelDelivery['incoming']['images']>[number]['attachmentId'],
      mediaType: 'image/png', bytes: 1, width: 1, height: 1, name: 'image.png',
    }
    message.incoming.images = [attachment]
    message.error = 'delivery-outcome-unknown'
    message.replyParts = [
      { type: 'text', status: 'delivered', receipt: 'accepted-text', error: '' },
      { type: 'image', attachment, status: 'unknown', receipt: '', error: 'delivery-outcome-unknown' },
      { type: 'image', attachment, status: 'cancelled', receipt: '', error: '' },
    ]
    const test = await bench({ ...empty, nodes: [node], deliveries: [message] })
    fireEvent.click(await test.view.findByRole('tab', { name: en.sessions }))
    expect(test.remote.imagePreview).not.toHaveBeenCalled()
    expect(test.view.getAllByText(en['error.delivery-outcome-unknown']).some(element => element.closest('details') === null)).toBe(true)
    expect(test.view.queryByText(message.incoming.text)).toBeNull()
    expect(test.view.queryByText(message.response)).toBeNull()
    const details = test.view.getByText(en.details).closest('details')
    expect(details?.open).toBe(false)
    fireEvent.click(test.view.getByText(en.details))
    expect(details?.open).toBe(true)
    expect(test.view.getByText('accepted-text')).toBeTruthy()
    expect(test.view.getByText(en['part.cancelled'])).toBeTruthy()
    fireEvent.click(test.view.getByRole('button', { name: 'Reply image 2' }))
    await waitFor(() => { expect(test.remote.imagePreview).toHaveBeenCalledWith(message.id, 'reply', 1, expect.any(AbortSignal)) })
    expect(await screen.findByRole('img', { name: 'image.png' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.close }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(test.view.getByRole('button', { name: 'Received image 1' })).toBeTruthy()
  })
})
