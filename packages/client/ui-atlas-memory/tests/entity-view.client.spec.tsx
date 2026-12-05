// @vitest-environment jsdom
/** 图、列表、当前证据与候选筛选使用同一投影。 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MemoryView } from '../src/client/controller.ts'
import { EntityView } from '../src/client/EntityView.tsx'
import { en } from '../src/client/locales.ts'

vi.mock('react-force-graph-2d', async () => ({ default: (await import('./force-graph-fixture.client.tsx')).MockForceGraph }))
vi.mock('../src/client/canvas-surface.ts', async original => ({
  ...await original<typeof import('../src/client/canvas-surface.ts')>(),
  observeCanvasSurface: (await import('./force-graph-fixture.client.tsx')).observe,
}))

beforeEach(() => { vi.stubGlobal('matchMedia', () => ({ matches: true })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function openFilters(): void {
  const button = screen.getByRole('button', { name: /^Filters/ })
  if (button.getAttribute('aria-expanded') === 'false') fireEvent.click(button)
}
function management() { return { onQueryEntities: vi.fn(async () => {}), onEntityCommand: vi.fn(async () => true) } }
function fixture(): MemoryView {
  const a = 'a' as AtlasEntityId; const b = 'b' as AtlasEntityId; const id = 'evidence' as AtlasMemoryId
  const entry: MemoryEntry = { id, kind: 'fact', scope: { kind: 'personal' }, title: 'Current fact', text: 'Current body', source: { label: 'Material v2', text: 'Unique current source' },
    revision: 2, version: 'v2', status: 'confirmed', enabled: true, history: [], entities: [a], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 2 }
  const state: MemoryView = { graphQuery: { scope: { kind: 'personal' }, includeCandidates: false }, catalog: null, graphLoading: false, busy: false, loading: false, error: null, saved: false,

    graph: { revision: 5, scope: { kind: 'personal' }, entities: [{ id: a, name: 'Atlas', aliases: ['Project A'], scope: { kind: 'personal' } },
      { id: b, name: 'DSH', aliases: [], scope: { kind: 'personal' } },
      { id: 'c' as AtlasEntityId, name: 'Isolated', aliases: [], scope: { kind: 'personal' } }], relations: [{ from: a, to: b, label: 'built on', memoryId: id }], entries: [entry], truncated: false } }
  if (state.graph !== null) state.entityPage = { revision: state.graph.revision, scope: state.graph.scope, offset: 0, limit: 20, total: state.graph.entities.length, hasMore: false, items: state.graph.entities.map(entity => ({ entity, memoryCount: entity.id === 'c' ? 0 : 1, relationCount: entity.id === 'c' ? 0 : 1 })) }
  return state
}
it('distinguishes visible entity types and updates their legend after classification', () => {
  const state = fixture()
  if (state.graph === null) throw new Error('缺少图谱')
  state.graph = { ...state.graph, entities: state.graph.entities.map((entity, index) => ({ ...entity,
    type: index === 0 ? 'person' : index === 1 ? 'organization' : 'unclassified' })) }
  const props = { ...management(), renderFactorySlot: () => null, useMemory: <T,>(select: (view: MemoryView) => T) => select(state),
    onGraph: async () => {}, t: makeTranslate(en) }
  const view = render(<EntityView {...props} />)
  const legend = screen.getByRole('group', { name: en['graph.typeLegend'] })
  expect(within(legend).getByText('Person 1')).toBeDefined()
  expect(within(legend).getByText('Organization 1')).toBeDefined()
  expect(within(legend).getByText('Unclassified 1')).toBeDefined()
  expect(screen.getByRole('group', { name: en.graphLegendTitle }).textContent).toBe(en['graph.confirmedRelation'])
  state.graph = { ...state.graph, entities: state.graph.entities.map((entity, index) => index === 2 ?
    { ...entity, type: 'organization' } : entity) }
  view.rerender(<EntityView {...props} />)
  expect(within(legend).getByText('Organization 2')).toBeDefined()
  expect(within(legend).queryByText('Unclassified 1')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  expect(screen.queryByRole('group', { name: en['graph.typeLegend'] })).toBeNull()
})
it('shows actual relation evidence, shares aliases with list search and requests candidate scope explicitly', () => {
  const state = fixture()
  const address = { sessionId: 'fixture-conversation' as SessionId, messageId: 'fixture-message' as MessageId }
  if (state.graph?.entries[0] === undefined) throw new Error('缺少关系证据')
  Object.assign(state.graph.entries[0].source, address)
  const onGraph = vi.fn(async () => {})
  const onOpenSource = vi.fn()
  const view = render(<EntityView {...management()} renderFactorySlot={() => null}
    useMemory={selector => selector(state)}
    onGraph={onGraph} onOpenSource={onOpenSource} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByRole('button', { name: /built on/ }))
  const inspector = within(screen.getByRole('complementary', { name: en.relationDetails }))
  expect(inspector.getByRole('heading', { name: 'built on' })).toBeDefined()
  expect(inspector.getByText(en['relation.from']).nextElementSibling?.textContent).toContain('Atlas')
  expect(inspector.getByText(en['relation.to']).nextElementSibling?.textContent).toContain('DSH')
  expect(inspector.getByText('Current body')).toBeDefined()
  expect(inspector.getByText('Unique current source')).toBeDefined()
  fireEvent.click(inspector.getByRole('button', { name: en['source.openMessage'] }))
  expect(onOpenSource).toHaveBeenCalledWith(address)
  fireEvent.click(inspector.getByRole('button', { name: /DSH/ }))
  const entity = within(screen.getByRole('complementary', { name: en.nodeDetails }))
  expect(entity.getByRole('heading', { name: 'DSH' })).toBeDefined()
  fireEvent.click(entity.getByRole('button', { name: /Atlas → built on → DSH/ }))
  expect(inspector.getByRole('heading', { name: 'built on' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  fireEvent.change(screen.getByLabelText(en.searchEntities), { target: { value: 'Project A' } })
  expect(screen.getByRole('button', { name: /Atlas/ })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'DSH' })).toBeNull()
  openFilters()
  fireEvent.click(screen.getByLabelText(en.showCandidates))
  fireEvent.click(screen.getByRole('button', { name: en.applyScope }))
  expect(onGraph).toHaveBeenCalledWith({ scope: { kind: 'personal' }, includeCandidates: true, query: 'Project A' })
  view.rerender(<EntityView {...management()} renderFactorySlot={() => null}
    useMemory={selector => selector({ ...state, graph: null, graphLoading: true })}
    onGraph={onGraph}
    t={makeTranslate(en)} />)
  expect(screen.queryByText('Unique current source')).toBeNull()
})

it('focuses real neighbors, filters isolated nodes and restores keyboard focus after details close', () => {
  const state = fixture()
  render(<EntityView {...management()} renderFactorySlot={() => null}
    useMemory={selector => selector(state)}
    onGraph={async () => {}} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByTestId('node:a'))
  const detail = screen.getByRole('complementary', { name: en.nodeDetails })
  expect(within(detail).getByText('Project A')).toBeDefined()
  const scroll = vi.fn()
  Object.defineProperty(detail, 'scrollIntoView', { value: scroll })
  fireEvent.click(screen.getByRole('button', { name: en.viewDetails }))
  expect(document.activeElement).toBe(detail)
  expect(scroll).toHaveBeenCalledWith({ block: 'start' })
  fireEvent.click(within(detail).getByRole('button', { name: en.focusNeighborhood }))
  expect(screen.getByText('Visible entities: 2 · Relations: 1')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Isolated' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.closeDetails }))
  expect(document.activeElement?.getAttribute('aria-label')).toBe(en['view.graph'])
  fireEvent.click(screen.getByRole('button', { name: en.showEntireGraph }))
  openFilters()
  fireEvent.click(screen.getByRole('combobox', { name: en.filterEntities }))
  fireEvent.click(screen.getByRole('option', { name: en['filter.isolated'] }))
  expect(screen.getByTestId('node:c')).toBeDefined()
  expect(screen.queryByTestId('node:a')).toBeNull()
  expect(screen.getByText('Visible entities: 1 · Relations: 0')).toBeDefined()
})

it('zooms and resets the canvas, and drops old details during a pending or failed refresh', () => {
  const state = fixture()
  const props = { onGraph: async () => {}, t: makeTranslate(en) }
  const view = render(<EntityView {...management()} renderFactorySlot={() => null} {...props} useMemory={selector => selector(state)} />)
  fireEvent.keyDown(screen.getByRole('group', { name: en['view.graph'] }), { key: 'Home' })
  const fit = screen.getByRole('button', { name: en.zoomLevel }).textContent
  fireEvent.click(screen.getByRole('button', { name: en.zoomIn }))
  expect(screen.getByRole('button', { name: en.zoomLevel }).textContent).not.toBe(fit)
  fireEvent.keyDown(screen.getByRole('group', { name: en['view.graph'] }), { key: 'Home' })
  expect(screen.getByRole('button', { name: en.zoomLevel }).textContent).toBe(fit)
  fireEvent.click(screen.getByRole('button', { name: /built on/ }))
  expect(screen.getByRole('complementary', { name: en.relationDetails })).toBeDefined()
  view.rerender(<EntityView {...management()} renderFactorySlot={() => null} {...props}
    useMemory={selector => selector({ ...state, graphLoading: true })} />)
  expect(screen.queryByText('Unique current source')).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()
  view.rerender(<EntityView {...management()} renderFactorySlot={() => null} {...props}
    useMemory={selector => selector({ ...state, error: 'error.generic' })} />)
  expect(screen.getByRole('alert').textContent).toContain(en['error.generic'])
  expect(screen.queryByRole('complementary')).toBeNull()
})

it('highlights alias matches without removing graph context or changing engine coordinates', async () => {
  const { rendered } = await import('./force-graph-fixture.client.tsx')
  const state = fixture()
  render(<EntityView {...management()} renderFactorySlot={() => null}
    useMemory={selector => selector(state)}
    onGraph={async () => {}} t={makeTranslate(en)} />)
  const data = rendered.props?.graphData
  const node = data?.nodes[0]
  if (node === undefined) throw new Error('缺少验收节点')
  node.x = 215; node.y = -80; node.fx = 215; node.fy = -80
  fireEvent.change(screen.getByLabelText(en.searchEntities), { target: { value: 'Project A' } })
  expect(screen.getByText('Entities: 3 · Relations: 1')).toBeDefined()
  expect(screen.getByTestId('node:b')).toBeDefined()
  expect(rendered.props?.graphData).toBe(data)
  expect(node.x).toBe(215)
  fireEvent.click(screen.getByRole('option', { name: `Atlas ${en['entity.type.unclassified']}` }))
  expect(screen.getByRole('complementary', { name: en.nodeDetails })).toBeDefined()
  expect(rendered.props?.graphData).toBe(data)
  expect(node.fx).toBe(215)
  fireEvent.click(screen.getByRole('button', { name: en.focusNeighborhood }))
  fireEvent.click(screen.getByRole('button', { name: en.showEntireGraph }))
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  fireEvent.click(screen.getByRole('button', { name: en['view.graph'] }))
  expect(rendered.props?.graphData).toBe(data)
  expect(node.x).toBe(215)
})

it('locates relation evidence with the keyboard and discards results from an older projection', () => {
  const state = fixture()
  const props = { onGraph: async () => {}, t: makeTranslate(en) }
  const view = render(<EntityView {...management()} renderFactorySlot={() => null} {...props} useMemory={selector => selector(state)} />)
  const search = screen.getByRole('combobox', { name: en.searchEntities })
  fireEvent.change(search, { target: { value: 'current BODY' } })
  expect(screen.getByRole('option', { name: `Atlas → built on → DSH ${en.relationDetails}` })).toBeDefined()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(screen.getByRole('complementary', { name: en.relationDetails })).toBeDefined()
  expect(screen.getByText('Unique current source')).toBeDefined()
  view.rerender(<EntityView {...management()} renderFactorySlot={() => null} {...props}
    useMemory={selector => selector({ ...state, graph: null, graphLoading: true })} />)
  fireEvent.focus(search)
  expect(screen.queryByRole('option', { name: /Atlas → built on/ })).toBeNull()
  expect(screen.queryByText('Unique current source')).toBeNull()
})

it('opens a keyboard-focused node and does not activate a node hidden by the filter', () => {
  const state = fixture()
  render(<EntityView {...management()} renderFactorySlot={() => null}
    useMemory={selector => selector(state)}
    onGraph={async () => {}} t={makeTranslate(en)} />)
  const canvas = screen.getByRole('group', { name: en['view.graph'] })
  fireEvent.keyDown(canvas, { key: 'ArrowRight' })
  fireEvent.keyDown(canvas, { key: 'Enter' })
  expect(screen.getByRole('complementary', { name: en.nodeDetails })).toBeDefined()
  openFilters()
  fireEvent.click(screen.getByRole('combobox', { name: en.filterEntities }))
  fireEvent.click(screen.getByRole('option', { name: en['filter.isolated'] }))
  fireEvent.keyDown(canvas, { key: 'Enter' })
  expect(screen.queryByRole('complementary')).toBeNull()
  fireEvent.keyDown(canvas, { key: 'ArrowRight' })
  fireEvent.keyDown(canvas, { key: 'Enter' })
  expect(within(screen.getByRole('complementary', { name: en.nodeDetails })).getByRole('heading', { name: 'Isolated' })).toBeDefined()
})

it('presents one entity list with relation counts and evidence instead of graph overlays', async () => {
  render(<EntityView {...management()} renderFactorySlot={() => null} useMemory={selector => selector(fixture())}
    onGraph={async () => {}} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  expect(screen.queryByRole('group', { name: en.graphLegendTitle })).toBeNull()
  expect(screen.getByRole('searchbox', { name: en.searchEntities })).toBeDefined()
  const list = screen.getByRole('list', { name: en['view.list'] })
  const rows = within(list).getAllByRole('listitem').map(row => row.textContent)
  expect(rows).toEqual(['AtlasUnclassifiedProject A1 memories1 relations', 'DSHUnclassified1 memories1 relations', 'IsolatedUnclassified0 memories0 relations'])
  await expect(`${JSON.stringify({ rows }, null, 2)}\n`).toMatchFileSnapshot('./expected/entity-list.expected.json')
})

it('emphasizes only the selected relationship, and all direct edges when selecting its node', async () => {
  const { rendered } = await import('./force-graph-fixture.client.tsx')
  const state = fixture()
  if (state.graph === null) throw new Error('缺少图谱')
  state.graph.relations.push({ from: 'a' as AtlasEntityId, to: 'c' as AtlasEntityId, label: 'other edge', memoryId: 'evidence' as AtlasMemoryId })
  render(<EntityView {...management()} renderFactorySlot={() => null}
    useMemory={selector => selector(state)}
    onGraph={async () => {}} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByRole('button', { name: /built on/ }))
  const links = rendered.props?.graphData?.links
  if (links?.[0] === undefined || links[1] === undefined) throw new Error('缺少关系样例')
  const relationColors = rendered.props?.linkColor
  if (typeof relationColors !== 'function') throw new Error('缺少颜色回调')
  expect(relationColors(links[0])).toBe('blue')
  expect(relationColors(links[1])).toBe('silver')
  fireEvent.click(screen.getByTestId('node:a'))
  const nodeColors = rendered.props?.linkColor
  if (typeof nodeColors !== 'function') throw new Error('缺少颜色回调')
  expect(nodeColors(links[0])).toBe('blue')
  expect(nodeColors(links[1])).toBe('blue')
})

it('sends search and type filters to the full catalog and paginates independently of the bounded graph', () => {
  const state = fixture()
  if (state.entityPage === undefined) throw new Error('缺少实体目录')
  state.entityPage = { ...state.entityPage, total: 95, hasMore: true }
  const callbacks = management()
  const onGraph = vi.fn(async () => {})
  const props = { ...callbacks, onGraph, renderFactorySlot: () => null, t: makeTranslate(en) }
  const view = render(<EntityView {...props} useMemory={select => select(state)} />)
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  fireEvent.click(screen.getByRole('button', { name: en['entity.next'] }))
  expect(callbacks.onQueryEntities).toHaveBeenCalledWith({ scope: { kind: 'personal' }, offset: 20, limit: 20 })
  fireEvent.change(screen.getByRole('searchbox', { name: en.searchEntities }), { target: { value: 'Last entity 94' } })
  openFilters()
  fireEvent.click(screen.getByRole('combobox', { name: en['entity.type'] }))
  fireEvent.click(screen.getByRole('option', { name: en['entity.type.tool'] }))
  fireEvent.click(screen.getByRole('button', { name: en.applyScope }))
  const filters = { scope: { kind: 'personal' }, query: 'Last entity 94', type: 'tool' }
  expect(callbacks.onQueryEntities).toHaveBeenLastCalledWith({ ...filters, includeMerged: false, offset: 0, limit: 20 })
  expect(onGraph).toHaveBeenLastCalledWith({ ...filters, includeCandidates: false })
  const tail = { id: 'tail' as AtlasEntityId, name: 'Last entity 94', type: 'tool' as const, aliases: [], scope: { kind: 'personal' as const } }
  view.rerender(<EntityView {...props} useMemory={select => select({ ...state, entityPage: {
    revision: 6, scope: tail.scope, items: [{ entity: tail, memoryCount: 7, relationCount: 2 }],
    offset: 0, limit: 20, total: 1, hasMore: false,
  } })} />)
  fireEvent.click(screen.getByRole('list', { name: en['view.list'] }).querySelector('button')!)
  expect(onGraph).toHaveBeenLastCalledWith({ scope: tail.scope, includeCandidates: false, entityId: tail.id })
  expect(screen.getByText('7 memories')).toBeDefined()
  expect(screen.getByText('2 relations')).toBeDefined()
})

it('refreshes the current graph and strict entity page, includes merged identities explicitly and pages backward', () => {
  const state = fixture()
  if (state.entityPage === undefined) throw new Error('缺少实体目录')
  state.entityPage = { ...state.entityPage, offset: 20, total: 45, hasMore: true }
  state.entityQuery = { scope: { kind: 'personal' }, query: 'Atlas', limit: 20, offset: 20 }
  const callbacks = management()
  const onGraph = vi.fn(async () => {})
  render(<EntityView {...callbacks} renderFactorySlot={() => null} useMemory={select => select(state)}
    onGraph={onGraph} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(callbacks.onQueryEntities).toHaveBeenCalledWith(state.entityQuery)
  expect(onGraph).toHaveBeenCalledWith(state.graphQuery)
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  fireEvent.click(screen.getByRole('button', { name: en['entity.previous'] }))
  expect(callbacks.onQueryEntities).toHaveBeenLastCalledWith({ ...state.entityQuery, offset: 0, limit: 20 })
  fireEvent.click(screen.getByRole('button', { name: en['entity.next'] }))
  expect(callbacks.onQueryEntities).toHaveBeenLastCalledWith({ ...state.entityQuery, offset: 40, limit: 20 })
  openFilters()
  fireEvent.click(screen.getByRole('switch', { name: en['entity.includeMerged'] }))
  expect(callbacks.onQueryEntities).toHaveBeenLastCalledWith({ ...state.entityQuery, includeMerged: true, offset: 0 })
})

it('shows filtered context and current merged evidence, then closes details with Escape and opens a direct relationship', () => {
  const state = fixture()
  if (state.graph === null) throw new Error('缺少图谱')
  const graph = state.graph
  const a = graph.entities[0]!
  const source = { ...a, id: 'merged-source' as AtlasEntityId, mergedInto: a.id, type: 'project' as const,
    description: 'Previous identity' }
  graph.matchedEntityIds = [a.id]
  graph.entries.push({ ...graph.entries[0]!, id: 'candidate' as AtlasMemoryId, status: 'candidate',
    title: 'Candidate evidence', text: 'Candidate body', entities: [source.id, graph.entities[2]!.id] })
  graph.relations.push({ from: a.id, to: graph.entities[1]!.id, memoryId: 'candidate' as AtlasMemoryId, label: 'proposed link' })
  state.catalog = { revision: graph.revision, entries: graph.entries, entities: [...graph.entities, source], relations: graph.relations,
    controls: { recall: true, capture: true, sessions: {} } }
  render(<EntityView {...management()} renderFactorySlot={() => null} useMemory={select => select(state)}
    onGraph={async () => {}} t={makeTranslate(en)} />)
  expect(screen.getByText(en['entity.filteredContext'])).toBeDefined()
  fireEvent.click(screen.getByTestId('node:a'))
  const detail = screen.getByRole('complementary', { name: en.nodeDetails })
  fireEvent.click(within(detail).getByText(`${en.linkedEvidence} (2)`))
  fireEvent.click(within(detail).getByRole('button', { name: /Candidate evidence/ }))
  expect(within(detail).getByText('Candidate body')).toBeDefined()
  expect(within(detail).getByRole('heading', { name: `${en.relatedRelations} (2)` })).toBeDefined()
  fireEvent.click(within(detail).getByRole('button', { name: /proposed link/ }))
  expect(screen.getByRole('complementary', { name: en.relationDetails })).toBeDefined()
  fireEvent.keyDown(screen.getByRole('complementary'), { key: 'ArrowRight' })
  expect(screen.getByRole('complementary')).toBeDefined()
  fireEvent.keyDown(screen.getByRole('complementary'), { key: 'Escape' })
  expect(screen.queryByRole('complementary')).toBeNull()
})

it('keeps scoped merged identities visible only after requesting them and shows their distinguishing descriptions', () => {
  const state = fixture()
  if (state.graph === null) throw new Error('缺少图谱')
  const scope = { kind: 'project' as const, key: '/atlas' }
  const canonical = { ...state.graph.entities[0]!, scope, type: 'project' as const, description: '' }
  const merged = { ...canonical, id: 'source' as AtlasEntityId, name: 'Old Atlas', description: 'Previous identity', mergedInto: canonical.id }
  const graph = { ...state.graph, scope, entities: [canonical], relations: [], entries: [] }
  state.graph = graph
  state.graphQuery = { scope, includeCandidates: false }
  state.catalog = { revision: 1, entities: [canonical, merged], entries: [], relations: [],
    controls: { capture: true, recall: true, sessions: {} } }
  state.entityPage = { revision: 1, scope, items: [{ entity: canonical, memoryCount: 0, relationCount: 0 }],
    offset: 0, limit: 20, total: 1, hasMore: false }
  const props = { ...management(), renderFactorySlot: () => null, onGraph: vi.fn(async () => {}), t: makeTranslate(en) }
  const view = render(<EntityView {...props} useMemory={select => select(state)} />)
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  openFilters()
  fireEvent.click(screen.getByRole('switch', { name: en['entity.includeMerged'] }))
  const page = { ...state.entityPage, items: [...state.entityPage.items, { entity: merged, memoryCount: 0, relationCount: 0 }], total: 2 }
  view.rerender(<EntityView {...props} useMemory={select => select({ ...state, entityPage: page })} />)
  fireEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /Old Atlas/ }))
  const detail = screen.getByRole('complementary', { name: en.nodeDetails })
  expect(within(detail).getByText('/atlas')).toBeDefined()
  expect(within(detail).getByText('Previous identity')).toBeDefined()
  expect(within(detail).getByText(en['entity.type.project'], { selector: '[data-entity-type]' })).toBeDefined()
  expect(within(detail).getByText(en['entity.merged'])).toBeDefined()
  expect(within(detail).getByText(en.noEvidence)).toBeDefined()
  fireEvent.click(within(detail).getByRole('button', { name: en.closeDetails }))
  fireEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /^Atlas/ }))
  expect(screen.queryByText('Previous identity')).toBeNull()
})

it('applies empty filters without a prior page and refreshes or pages with the explicit default scope', () => {
  const state = fixture()
  if (state.graph === null) throw new Error('缺少图谱')
  state.graph = { ...state.graph, truncated: true, relations: [] }
  delete state.entityPage
  const onGraph = vi.fn(async () => {})
  const callbacks = management()
  const props = { ...callbacks, onGraph, renderFactorySlot: () => null, t: makeTranslate(en) }
  const view = render(<EntityView {...props} useMemory={select => select(state)} />)
  expect(screen.getByText(en.graphTruncated)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(screen.queryByRole('button', { name: en.applyScope })).toBeNull()
  expect(callbacks.onQueryEntities).toHaveBeenLastCalledWith({ scope: { kind: 'personal' }, offset: 0, limit: 20 })
  openFilters()
  fireEvent.click(screen.getByRole('combobox', { name: en.filterEntities }))
  fireEvent.click(screen.getByRole('option', { name: en['filter.linked'] }))
  expect(screen.getByText(en.noEntityMatches)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  expect(within(screen.getByRole('list')).getByText(en.noEntityMatches)).toBeDefined()
  view.rerender(<EntityView {...props} useMemory={select => select({ ...state, entityPage: { revision: 1,
    scope: { kind: 'personal' }, items: [], offset: 20, limit: 20, total: 40, hasMore: false } })} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.previous'] }))
  expect(callbacks.onQueryEntities).toHaveBeenLastCalledWith({ scope: { kind: 'personal' }, offset: 0, limit: 20 })
  view.rerender(<EntityView {...props} useMemory={select => select({ ...state, graphQuery: { ...state.graphQuery, entityId: 'a' as AtlasEntityId } })} />)
  fireEvent.click(screen.getByRole('button', { name: en['view.graph'] }))
  expect(onGraph).toHaveBeenLastCalledWith({ scope: { kind: 'personal' }, includeCandidates: false })
})

it('presents empty, loading and failed list or graph states with a concrete retry', () => {
  let state = fixture()
  const onGraph = vi.fn(async () => {})
  const callbacks = management()
  const useMemory: Parameters<typeof EntityView>[0]['useMemory'] = select => select(state)
  const props = { ...callbacks, onGraph, renderFactorySlot: () => null, useMemory, t: makeTranslate(en) }
  const view = render(<EntityView {...props} />)
  state = { ...state, error: 'error.generic' }
  view.rerender(<EntityView {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(onGraph).toHaveBeenCalledWith(state.graphQuery)
  state = { ...state, error: null, graph: null }
  view.rerender(<EntityView {...props} />)
  expect(screen.getByText(en.noEntities)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  state = { ...state, entitiesLoading: true }
  view.rerender(<EntityView {...props} />)
  expect(screen.getByRole('status', { name: en.loading })).toBeDefined()
  state = { ...state, entitiesLoading: false, entityPage: { revision: 1, scope: { kind: 'personal' },
    items: [], offset: 0, limit: 20, total: 0, hasMore: false } }
  view.rerender(<EntityView {...props} />)
  expect(screen.getByText(en.noEntityMatches)).toBeDefined()
  expect(screen.getByText('0–0 of 0')).toBeDefined()
  openFilters()
  fireEvent.click(screen.getByRole('switch', { name: en['entity.includeMerged'] }))
  expect(callbacks.onQueryEntities).toHaveBeenCalledWith({ scope: { kind: 'personal' }, includeMerged: true, offset: 0 })
})

it('returns from a focused list entity to a searched, typed graph and restores focus to its list row on close', () => {
  const state = fixture()
  state.graphQuery = { ...state.graphQuery, entityId: 'a' as AtlasEntityId }
  const onGraph = vi.fn(async () => {})
  render(<EntityView {...management()} renderFactorySlot={() => null} useMemory={select => select(state)}
    onGraph={onGraph} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByRole('button', { name: en['view.list'] }))
  const list = screen.getByRole('list', { name: en['view.list'] })
  const row = within(list).getByRole('button', { name: /Atlas/ })
  fireEvent.click(row)
  fireEvent.click(screen.getByRole('button', { name: en.closeDetails }))
  expect(document.activeElement).toBe(row)
  fireEvent.change(screen.getByRole('searchbox', { name: en.searchEntities }), { target: { value: 'Atlas' } })
  openFilters()
  fireEvent.click(screen.getByRole('combobox', { name: en['entity.type'] }))
  fireEvent.click(screen.getByRole('option', { name: en['entity.type.project'] }))
  fireEvent.click(screen.getByRole('button', { name: en['view.graph'] }))
  expect(onGraph).toHaveBeenLastCalledWith({ scope: { kind: 'personal' }, includeCandidates: false, query: 'Atlas', type: 'project' })
})
