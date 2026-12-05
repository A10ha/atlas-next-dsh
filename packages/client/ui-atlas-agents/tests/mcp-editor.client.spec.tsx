// @vitest-environment jsdom
/** MCP 表单使用真实共享草稿验证敏感值隔离和检查顺序。 @module */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { McpId, McpServer, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import { McpEditor, type McpEditorProps } from '../src/client/McpEditor.tsx'
import { createConfigViewStore } from '../src/client/view-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function connection(patch: Partial<McpServer> = {}): McpServer {
  return { id: 'mcp-editor' as McpId, revision: 0, name: 'Project tools', namespace: 'project', enabled: true,
    transport: 'streamable-http', url: 'https://mcp.example.test/service', command: '', args: [], cwd: '',
    env: {}, envRefs: {}, headers: {}, headerRefs: {}, ...patch }
}
function EditorHarness(props: Omit<McpEditorProps, 'server'>) {
  const server = props.useStore(value => value.server), tab = props.useStore(value => value.tab)
  return server === null ? null : <div hidden={tab !== 'mcp'}><McpEditor {...props} server={server} /></div>
}
function mount(server = connection(), overrides: Partial<Omit<McpEditorProps, 'server'>> = {}, revision: number | null = null) {
  const store = createConfigViewStore().create()
  store.actions.editServer(server, revision)
  const catalog: RoleCatalog = { roles: [], defaultId: '', resources: { servers: revision === null ? [] : [server],
    statuses: [], skills: [], directories: [], complete: true, diagnostics: [] } }
  const props: Omit<McpEditorProps, 'server'> = {
    useStore: bindSnapshotSelector(store), actions: store.actions, t: makeTranslate(en), catalog, checking: false,
    saveServer: vi.fn<McpEditorProps['saveServer']>(async value => ({ ...value, revision: value.revision + 1 })),
    deleteServer: vi.fn<McpEditorProps['deleteServer']>(async () => true), cancelGeneration: vi.fn(),
    onCheck: vi.fn<McpEditorProps['onCheck']>(async () => {}), ...overrides,
  }
  const view = render(<EditorHarness {...props} />)
  return { store, props, view }
}
function choose(label: string, option: string): void {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(screen.getByRole('option', { name: option }))
}
function bearerToken(value = 'private-token'): HTMLInputElement {
  choose(en.mcpAuth, en.mcpBearer)
  const token = screen.getByLabelText<HTMLInputElement>(en.secret)
  fireEvent.change(token, { target: { value } })
  return token
}
async function save(label: string = en.save): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })) })
}

describe('MCP connection editor', () => {
  it('validates external variables only in the selected connection and authentication mode', async () => {
    const h = mount(connection({ command: 'node', headers: { Authorization: 'Bearer ${env:TOKEN}' } }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(true)
    choose(en.mcpAuth, en.mcpNoAuth)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(false)
    await save()
    expect(h.props.saveServer).toHaveBeenCalledWith(expect.objectContaining({ transport: 'streamable-http', headers: {} }), null, [])
    fireEvent.click(screen.getByRole('radio', { name: en.stdio }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(false)
  })

  it('shows imported variable placeholders in sensitive fields and masks the entered value', () => {
    mount(connection(), { initialSecrets: [{ target: 'header', key: 'X-Api-Key', value: '${input:API_KEY}' }] })
    const input = screen.getByLabelText<HTMLInputElement>(`${en.headers} ${en.mcpValue} 1`)
    expect(input.type).toBe('text')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getAllByRole('alert').map(node => node.textContent)).toEqual([en.mcpVariables])
    fireEvent.change(input, { target: { value: 'private-value' } })
    expect(input.type).toBe('password')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(false)
  })

  it('saves a local connection without being blocked by unused remote variables', async () => {
    const h = mount(connection({ transport: 'stdio', command: 'node', url: 'https://${input:HOST}.example/mcp' }),
      { initialSecrets: [{ target: 'header', key: 'Authorization', value: 'Bearer ${env:REMOTE_TOKEN}' }] })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(false)
    await save()
    expect(h.props.saveServer).toHaveBeenCalledWith(expect.objectContaining({ transport: 'stdio' }), null, [])
  })

  it('keeps ordinary values across resource tabs and excludes sensitive drafts from the shared store', () => {
    const h = mount(connection({ transport: 'stdio', command: 'node' }))
    fireEvent.click(screen.getByRole('button', { name: en.mcpAddVariable }))
    fireEvent.change(screen.getByLabelText(`${en.env} ${en.mcpKey} 1`), { target: { value: 'PROJECT' } })
    fireEvent.change(screen.getByLabelText(`${en.env} ${en.mcpValue} 1`), { target: { value: 'atlas' } })
    fireEvent.click(screen.getByRole('button', { name: en.mcpAddVariable }))
    fireEvent.change(screen.getByLabelText(`${en.env} ${en.mcpKey} 2`), { target: { value: 'API_TOKEN' } })
    choose(`${en.env} ${en.mcpValueType} 2`, en.mcpSensitive)
    fireEvent.change(screen.getByLabelText(`${en.env} ${en.mcpValue} 2`), { target: { value: 'private-environment' } })
    expect(h.store.getSnapshot().server?.env).toEqual({ PROJECT: 'atlas' })
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('private-environment')
    act(() => { h.store.actions.tab('skills') })
    act(() => { h.store.actions.tab('mcp') })
    expect(screen.getByLabelText<HTMLInputElement>(`${en.env} ${en.mcpValue} 1`).value).toBe('atlas')
    expect(screen.getByLabelText<HTMLInputElement>(`${en.env} ${en.mcpValue} 2`).value).toBe('private-environment')
    choose(`${en.env} ${en.mcpValueType} 2`, en.mcpReference)
    const reference = screen.getByLabelText<HTMLInputElement>(`${en.env} ${en.mcpValue} 2`)
    expect(reference.value).toBe('')
    fireEvent.change(reference, { target: { value: 'project-api-token' } })
    expect(h.store.getSnapshot().server?.envRefs).toEqual({ API_TOKEN: 'project-api-token' })
    choose(`${en.env} ${en.mcpValueType} 2`, en.mcpPlain)
    expect(screen.getByLabelText<HTMLInputElement>(`${en.env} ${en.mcpValue} 2`).value).toBe('')
  })

  it('sends a header secret separately without retaining it in the shared store', async () => {
    const h = mount()
    fireEvent.click(screen.getByRole('button', { name: en.mcpAddHeader }))
    fireEvent.change(screen.getByLabelText(`${en.headers} ${en.mcpKey} 1`), { target: { value: 'X-Api-Key' } })
    choose(`${en.headers} ${en.mcpValueType} 1`, en.mcpSensitive)
    fireEvent.change(screen.getByLabelText(`${en.headers} ${en.mcpValue} 1`), { target: { value: 'private-header' } })
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('private-header')
    await save()
    expect(h.props.saveServer).toHaveBeenCalledWith(expect.objectContaining({ headers: {} }), null,
      [{ target: 'header', key: 'X-Api-Key', value: 'private-header' }])
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('private-header')
  })

  it('rejects header keys that differ only in letter case', async () => {
    const h = mount(connection({ headers: { 'X-Team': 'one', 'x-team': 'two' } }))
    await save()
    expect(screen.getAllByRole('alert').map(value => value.textContent)).toEqual([en.mcpKeyDuplicate, en.mcpKeyDuplicate])
    expect(h.props.saveServer).not.toHaveBeenCalled()
  })

  it('saves a new service before checking it and replaces its token draft with a credential reference', async () => {
    const gate = Promise.withResolvers<McpServer | null>()
    const saveServer = vi.fn<McpEditorProps['saveServer']>(() => gate.promise)
    const h = mount(connection(), { saveServer })
    bearerToken()
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('private-token')
    await save(en.mcpSaveCheck)
    expect(saveServer).toHaveBeenCalledWith(expect.objectContaining({ headers: {}, headerRefs: {} }), null,
      [{ target: 'header', key: 'Authorization', value: 'Bearer private-token' }])
    expect(h.props.onCheck).not.toHaveBeenCalled()
    await act(async () => { gate.resolve(connection({ revision: 1, headerRefs: { Authorization: 'saved-token' } })) })
    expect(h.props.onCheck).toHaveBeenCalledExactlyOnceWith('mcp-editor')
    expect(screen.queryByLabelText(en.secret)).toBeNull()
    expect(screen.getByLabelText<HTMLInputElement>(en.mcpReference).value).toBe('saved-token')
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('private-token')
  })

  it('keeps imported environment and Bearer values local and saves their original values once', async () => {
    const saved = connection({ command: 'node', revision: 1, envRefs: { API_TOKEN: 'credential-env' },
      headerRefs: { Authorization: 'credential-auth', 'X-Api-Key': 'credential-header' } })
    const saveServer = vi.fn<McpEditorProps['saveServer']>(async () => saved), onSaved = vi.fn()
    const h = mount(connection({ command: 'node' }), { saveServer, onSaved, initialSecrets: [
      { target: 'env', key: 'API_TOKEN', value: 'imported-env-secret' },
      { target: 'header', key: 'Authorization', value: 'Bearer imported-bearer-secret' },
      { target: 'header', key: 'X-Api-Key', value: 'imported-header-secret' },
    ] })
    expect(screen.getByLabelText<HTMLInputElement>(en.secret).value).toBe('imported-bearer-secret')
    expect(screen.getByLabelText<HTMLInputElement>(`${en.headers} ${en.mcpValue} 1`).value).toBe('imported-header-secret')
    h.view.rerender(<EditorHarness {...h.props}
      initialSecrets={[{ target: 'header', key: 'Authorization', value: 'Bearer later-value' }]} />)
    expect(screen.getByLabelText<HTMLInputElement>(en.secret).value).toBe('imported-bearer-secret')
    fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.stdio) }))
    expect(screen.getByLabelText<HTMLInputElement>(`${en.env} ${en.mcpValue} 1`).value).toBe('imported-env-secret')
    fireEvent.click(screen.getByRole('radio', { name: new RegExp(en.http) }))
    expect(h.store.getSnapshot().server?.env).toEqual({})
    expect(h.store.getSnapshot().server?.headers).toEqual({})
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('imported-')
    await save()
    expect(saveServer).toHaveBeenCalledWith(expect.objectContaining({ env: {}, headers: {} }), null, expect.arrayContaining([
      { target: 'env', key: 'API_TOKEN', value: 'imported-env-secret' },
      { target: 'header', key: 'Authorization', value: 'Bearer imported-bearer-secret' },
      { target: 'header', key: 'X-Api-Key', value: 'imported-header-secret' },
    ]))
    expect(saveServer.mock.calls[0]?.[2]).toHaveLength(3)
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.mcpReference }).value).toBe('credential-auth')
    expect(screen.queryByDisplayValue('imported-bearer-secret')).toBeNull()
    expect(screen.queryByDisplayValue('imported-header-secret')).toBeNull()
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('imported-')
  })

  it('keeps the token when saving fails and clears it on switching to a reference', async () => {
    const h = mount(connection(), { saveServer: vi.fn<McpEditorProps['saveServer']>(async () => null) })
    const token = bearerToken()
    await save()
    expect(token.value).toBe('private-token')
    expect(h.store.getSnapshot().server).not.toBeNull()
    fireEvent.click(screen.getByRole('combobox', { name: `${en.secret} ${en.mcpValueType}` }))
    expect(screen.queryByRole('option', { name: en.mcpPlain })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: en.mcpReference }))
    expect(screen.getByLabelText<HTMLInputElement>(en.mcpReference).value).toBe('')
    expect(screen.queryByDisplayValue('private-token')).toBeNull()
    await save()
    expect(screen.getByRole('alert').textContent).toBe(en.mcpReferenceRequired)
    expect(h.props.saveServer).toHaveBeenCalledOnce()
  })

  it.each(['back', 'delete'] as const)('keeps a sensitive draft when cancelling %s', (action) => {
    const h = mount(connection({ revision: 1 }), {}, 1)
    const token = bearerToken()
    fireEvent.click(screen.getByRole('button', { name: action === 'back' ? en.back : en.remove }))
    const dialog = screen.getByRole('dialog', { name: action === 'back' ? en.confirmDiscard : en.mcpDeleteHeading })
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(token.value).toBe('private-token')
    expect(h.store.getSnapshot().server).not.toBeNull()
    expect(JSON.stringify(h.store.getSnapshot())).not.toContain('private-token')
    expect(h.props.deleteServer).not.toHaveBeenCalled()
  })

  it('leaves a new untouched form without asking to discard it', () => {
    const h = mount(connection({ name: '', url: '' }))
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(h.store.getSnapshot().server).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    { server: connection({ name: '' }), error: en.mcpNameRequired },
    { server: connection({ url: 'file:///mcp' }), error: en.mcpUrlInvalid },
    { server: connection({ transport: 'stdio', command: '' }), error: en.mcpCommandRequired },
  ])('reports required connection fields beside the form: $error', async ({ server, error }) => {
    const h = mount(server)
    await save()
    expect(screen.getByRole('alert').textContent).toBe(error)
    expect(h.props.saveServer).not.toHaveBeenCalled()
  })
})
