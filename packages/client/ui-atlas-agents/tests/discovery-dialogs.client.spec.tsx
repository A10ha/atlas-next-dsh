// @vitest-environment jsdom
/** 资源发现保留搜索语义、接入选择和预览所有权。 @module */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CatalogSourceState, McpCatalogPage, McpServer, McpSourceScan, SkillMarketId, SkillMarketPage, SkillMarketPreview, SkillMarketPreviewId, SkillTrashId } from '@deepseek-ai/dsh-atlas-agents/types'
import { McpCatalogDialog, SkillMarketDialog, SkillTrashDialog, type McpCatalogDialogProps, type SkillMarketDialogProps } from '../src/client/DiscoveryDialogs.tsx'
import { McpImportDialog, type McpImportDialogProps } from '../src/client/McpImportDialog.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en)
function source(name: CatalogSourceState['source']): CatalogSourceState {
  return { source: name, state: 'ready', fetchedAt: 1, error: null, retryAt: null }
}
function config(transport: McpServer['transport']): Omit<McpServer, 'id' | 'revision' | 'namespace'> {
  return { name: 'Registry example', enabled: false, transport, command: 'npx', args: ['example'], cwd: '',
    url: 'https://example.test/mcp', env: {}, envRefs: {}, headers: {}, headerRefs: {} }
}
function mcpPage(cursor: string | null = null): McpCatalogPage {
  return { source: source('mcp-registry'), cursor, items: [{ name: 'org.example/review', title: 'org.example/review',
    description: 'Review evidence', version: '1.0.0', sourceUrl: 'https://example.test', deprecated: false,
    connections: [{ label: 'HTTP', config: config('streamable-http') }, { label: 'npm', config: config('stdio') }] }] }
}
function marketPage(): SkillMarketPage {
  return { sources: [source('clawhub')], cursor: null, items: [{ id: brandString<SkillMarketId>('market-example'), source: 'clawhub',
    name: 'review', title: 'Market example', description: 'Review evidence', version: '1.0.0', sourceUrl: 'https://example.test' }] }
}
function marketPreview(): SkillMarketPreview {
  return { id: brandString<SkillMarketPreviewId>('preview-example'), sourceUrl: 'https://example.test', preview: {
    name: 'review', description: 'Review evidence', document: '# Review instructions', exists: false, fingerprint: 'review-fingerprint',
    files: [{ path: 'SKILL.md', size: 21 }],
  } }
}
async function mountMcp(overrides: Partial<McpCatalogDialogProps> = {}) {
  const props: McpCatalogDialogProps = { t, busy: false, browseMcpCatalog: vi.fn(async () => mcpPage()),
    cancelGeneration: vi.fn(), onClose: vi.fn(), onChoose: vi.fn(), ...overrides }
  let view: ReturnType<typeof render> | undefined
  await act(async () => { view = render(<McpCatalogDialog {...props} />) })
  if (view === undefined) throw new Error('Expected the discovery dialog to mount')
  return { props, view }
}
async function mountMarket(overrides: Partial<SkillMarketDialogProps> = {}) {
  const props: SkillMarketDialogProps = { t, busy: false, browseSkillMarket: vi.fn(async () => marketPage()),
    cancelGeneration: vi.fn(), onClose: vi.fn(), previewMarketSkill: vi.fn(async () => marketPreview()),
    importMarketSkill: vi.fn(async () => null), releaseMarketSkill: vi.fn(async () => {}), ...overrides }
  let view: ReturnType<typeof render> | undefined
  await act(async () => { view = render(<SkillMarketDialog {...props} />) })
  if (view === undefined) throw new Error('Expected the discovery dialog to mount')
  return { props, view }
}

it('keeps the selected MCP connection while loading another page and avoids repeating an unnamed title', async () => {
  const browse = vi.fn<McpCatalogDialogProps['browseMcpCatalog']>().mockResolvedValueOnce(mcpPage('next')).mockResolvedValueOnce(mcpPage())
  const h = await mountMcp({ browseMcpCatalog: browse })
  expect(screen.getByRole('heading', { name: 'org.example/review' })).toBeDefined()
  expect(screen.queryByText(/org\.example\/review\s*·\s*1\.0\.0/u)).toBeNull()
  fireEvent.click(screen.getByRole('combobox'))
  fireEvent.click(screen.getByRole('option', { name: 'npm' }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.catalogMore })) })
  fireEvent.click(screen.getByRole('button', { name: en.catalogReview }))
  expect(h.props.onChoose).toHaveBeenCalledWith(expect.objectContaining({ transport: 'stdio' }))
  expect(browse).toHaveBeenLastCalledWith({ query: '', cursor: 'next', refresh: false })
})

it('trims MCP queries and labels retained results with their successful query after a failed search', async () => {
  const browse = vi.fn<McpCatalogDialogProps['browseMcpCatalog']>().mockResolvedValueOnce(mcpPage())
    .mockResolvedValueOnce(mcpPage()).mockResolvedValueOnce(null)
  await mountMcp({ browseMcpCatalog: browse })
  fireEvent.change(screen.getByRole('textbox', { name: en.catalogSearch }), { target: { value: '  alpha  ' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.search })) })
  expect(browse).toHaveBeenLastCalledWith({ query: 'alpha', refresh: false })
  fireEvent.change(screen.getByRole('textbox', { name: en.catalogSearch }), { target: { value: 'unavailable' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.search })) })
  expect(screen.getByText('“alpha”', { exact: false })).toBeDefined()
  expect(screen.getByRole('heading', { name: 'org.example/review' })).toBeDefined()
})

it('releases a preview that completes after its dialog unmounts', async () => {
  const pending = Promise.withResolvers<SkillMarketPreview | null>()
  const h = await mountMarket({ previewMarketSkill: vi.fn(() => pending.promise) })
  fireEvent.click(screen.getByRole('button', { name: en.catalogReviewSkill }))
  h.view.unmount()
  await act(async () => { pending.resolve(marketPreview()); await pending.promise })
  expect(h.props.releaseMarketSkill).toHaveBeenCalledExactlyOnceWith(marketPreview().id)
})

it('releases the current preview on unmount and does not release it twice after returning to results', async () => {
  const h = await mountMarket()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.catalogReviewSkill })) })
  h.view.unmount()
  expect(h.props.releaseMarketSkill).toHaveBeenCalledExactlyOnceWith(marketPreview().id)
  const other = await mountMarket()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.catalogReviewSkill })) })
  fireEvent.click(screen.getByRole('button', { name: en.catalogBack }))
  other.view.unmount()
  expect(other.props.releaseMarketSkill).toHaveBeenCalledExactlyOnceWith(marketPreview().id)
})

it('retains a failed import preview and consumes it only after successful confirmation', async () => {
  const publish = vi.fn<SkillMarketDialogProps['importMarketSkill']>().mockResolvedValueOnce(null).mockResolvedValueOnce('review')
  const h = await mountMarket({ importMarketSkill: publish })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.catalogReviewSkill })) })
  const dialog = screen.getByRole('dialog', { name: en.catalogReviewSkill })
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en.skillImportConfirm })) })
  expect(h.props.onClose).not.toHaveBeenCalled()
  expect(within(dialog).getByText('Review instructions')).toBeDefined()
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en.skillImportConfirm })) })
  h.view.unmount()
  expect(h.props.onClose).toHaveBeenCalledOnce()
  expect(h.props.releaseMarketSkill).not.toHaveBeenCalled()
})

it('reports unavailable Skill sources without also claiming an empty catalog', async () => {
  await mountMarket({ browseSkillMarket: vi.fn<SkillMarketDialogProps['browseSkillMarket']>(async () => ({ items: [], cursor: null,
    sources: [{ ...source('clawhub'), fetchedAt: null, state: 'failed', error: 'network' }] })) })
  expect(screen.getByText(en.catalogNetwork)).toBeDefined()
  expect(screen.queryByText(en.catalogEmpty)).toBeNull()
  expect(screen.getByRole('listitem').textContent).toBe(en.catalogClawhub + en.catalogNetwork)
  expect(screen.queryByText(en.catalogWindow, { exact: false })).toBeNull()
})

it('continues an empty Skill result window without claiming there are no matches', async () => {
  const browse = vi.fn<SkillMarketDialogProps['browseSkillMarket']>()
    .mockResolvedValueOnce({ ...marketPage(), items: [], cursor: 'next' }).mockResolvedValueOnce(marketPage())
  await mountMarket({ browseSkillMarket: browse })
  expect(screen.queryByText(en.catalogEmpty)).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.catalogMore })) })
  expect(browse).toHaveBeenLastCalledWith({ query: '', cursor: 'next', refresh: false })
  expect(screen.getByRole('heading', { name: 'Market example' })).toBeDefined()
})

it('shows one empty result message without a second zero-result summary', async () => {
  const mcp = await mountMcp({ browseMcpCatalog: vi.fn(async () => ({ ...mcpPage(), items: [] })) })
  expect(screen.getAllByText(en.catalogEmpty)).toHaveLength(1)
  expect(screen.queryByText(en.catalogWindow, { exact: false })).toBeNull()
  mcp.view.unmount()
  await mountMarket({ browseSkillMarket: vi.fn(async () => ({ ...marketPage(), items: [] })) })
  expect(screen.getAllByText(en.catalogEmpty)).toHaveLength(1)
  expect(screen.queryByText(en.catalogWindow, { exact: false })).toBeNull()
})

it('rescans MCP sources after reopening and omits files without any service', async () => {
  const found: McpSourceScan = { sources: [
    { application: 'Empty client', path: '/empty.json', fingerprint: 'empty', error: null, entries: [] },
    { application: 'Cursor', path: '/cursor.json', fingerprint: 'snapshot', error: null,
      entries: [{ name: 'Example', transport: 'stdio', enabled: false, duplicate: false, issue: null }] },
  ] }
  const scan = vi.fn<McpImportDialogProps['scanMcpSources']>().mockResolvedValueOnce(found)
    .mockResolvedValueOnce({ sources: [{ ...found.sources[1]!, entries: [{ ...found.sources[1]!.entries[0]!, duplicate: true }] }] })
  const props: McpImportDialogProps = { open: true, busy: false, t, onClose: vi.fn(), onChoose: vi.fn(),
    previewServers: vi.fn(async () => []), scanMcpSources: scan, previewMcpSource: vi.fn(async () => null) }
  const view = render(<McpImportDialog {...props} />)
  fireEvent.click(screen.getByRole('tab', { name: en.mcpLocalSources }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.mcpScan })) })
  expect(screen.queryByText('Empty client')).toBeNull()
  expect(screen.getByText('Example')).toBeDefined()
  expect(screen.getAllByRole('button', { name: en.close })).toHaveLength(1)
  view.rerender(<McpImportDialog {...props} open={false} />)
  view.rerender(<McpImportDialog {...props} />)
  expect(screen.queryByText('Example')).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.mcpScan })) })
  expect(screen.getByText(en.mcpScanDuplicate)).toBeDefined()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.catalogReview }).disabled).toBe(true)
})

it('preserves pasted TOML and its selected format when the import dialog closes', async () => {
  const props: McpImportDialogProps = { open: true, busy: false, t, onClose: vi.fn(), onChoose: vi.fn(),
    previewServers: vi.fn(async () => []), scanMcpSources: vi.fn(async () => null), previewMcpSource: vi.fn(async () => null) }
  const view = render(<McpImportDialog {...props} />)
  fireEvent.click(screen.getByRole('combobox', { name: en.mcpImportFormat }))
  fireEvent.click(screen.getByRole('option', { name: en.mcpFormatToml }))
  const document = '[mcp_servers.example]\ncommand = "node"'
  fireEvent.change(screen.getByRole('textbox', { name: en.importMcp }), { target: { value: document } })
  view.rerender(<McpImportDialog {...props} open={false} />)
  view.rerender(<McpImportDialog {...props} />)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.importMcp }).value).toBe(document)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.skillPreview })) })
  expect(props.previewServers).toHaveBeenCalledExactlyOnceWith(document, 'toml')
  expect(screen.getByRole('combobox', { name: en.mcpImportFormat }).textContent).toBe(en.mcpFormatToml)
})

it('refreshes deleted packages after restoration and keeps a rejected restore visible', async () => {
  const first = { id: brandString<SkillTrashId>('first'), name: 'first-review', deletedAt: 1 }
  const added = { id: brandString<SkillTrashId>('added'), name: 'new-review', deletedAt: 2 }
  const read = vi.fn().mockResolvedValueOnce([first]).mockResolvedValueOnce([added])
  const restore = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(first.name)
  await act(async () => { render(<SkillTrashDialog t={t} busy={false} trashedSkills={read} restoreSkill={restore} onClose={vi.fn()} />) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.skillRestore })) })
  expect(screen.getByText(first.name)).toBeDefined()
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.skillRestore })) })
  expect(screen.queryByText(first.name)).toBeNull()
  expect(screen.getByText(added.name)).toBeDefined()
  expect(screen.queryByText(en.skillTrashEmpty)).toBeNull()
})
