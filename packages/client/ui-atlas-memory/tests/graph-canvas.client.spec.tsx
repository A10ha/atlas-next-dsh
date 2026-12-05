// @vitest-environment jsdom
/** 通过第三方引擎的公开回调验收绘制、指针、相机与释放，像素结果另由 Web 回归验证。 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasEntityId, AtlasMemoryId } from '@deepseek-ai/dsh-atlas-memory/types'
import { GraphCanvas, type GraphCanvasProps } from '../src/client/GraphCanvas.tsx'
import type { GraphNode, GraphLink } from '../src/client/graph-model.ts'
import { relationKey } from '../src/client/graph-model.ts'
import { en } from '../src/client/locales.ts'
import { physics, rendered, surfaceControl } from './force-graph-fixture.client.tsx'
import type { ForceLink, ForceRadial, ForceX, ForceY } from 'd3-force'

vi.mock('react-force-graph-2d', async () => ({ default: (await import('./force-graph-fixture.client.tsx')).MockForceGraph }))
vi.mock('../src/client/canvas-surface.ts', async original => ({ ...await original<typeof import('../src/client/canvas-surface.ts')>(),
  observeCanvasSurface: (await import('./force-graph-fixture.client.tsx')).observe }))
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerType: string
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? 'mouse' }
  })
  physics.forces.clear(); physics.reheats = 0; surfaceControl.immediate = true; rendered.props = null
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const id = (value: string): AtlasEntityId => brandString<AtlasEntityId>(value)
function fixture(): GraphCanvasProps {
  const entities = ['甲'.repeat(80), '乙', '丙', '丁'].map((name, index) => ({ id: id(String(index)), name,
    aliases: [], scope: { kind: 'personal' as const } }))
  const edges = [[0, 1], [1, 2], [0, 0]].map(([a, b], index) => ({ value: { from: entities[a!]!.id, to: entities[b!]!.id,
    label: `关联${index}`, memoryId: brandString<AtlasMemoryId>(`memory${index}`) }, candidate: index === 1 }))
  return { nodes: entities.map((entity, index) => ({ entity, degree: index === 3 ? 0 : 2 })),
    relations: edges, visible: entities.map(entity => entity.id), matchedNodes: [], matchedLinks: [], searching: false,
    selectedEntity: null, selectedRelation: null, locate: null, active: true, available: true, detailsOpen: false,
    onEntity: vi.fn(), onRelation: vi.fn(), onClear: vi.fn(), t: makeTranslate(en) }
}
function props() { if (rendered.props === null) throw new Error('引擎尚未装配'); return rendered.props }
function data() { const graph = props().graphData; if (graph === undefined) throw new Error('缺少图谱'); return graph }
function canvas() {
  const painted: { text: string; x: number; y: number }[] = []
  // 此宿主替身只实现适配器访问的 Canvas 方法，保留每次绘制的可观察结果。
  const ctx = Object.assign({} as CanvasRenderingContext2D, { canvas: document.createElement('canvas'), save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    setTransform: vi.fn(), moveTo: vi.fn(), quadraticCurveTo: vi.fn(), bezierCurveTo: vi.fn(), fillRect: vi.fn(), roundRect: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 8 }), strokeText: vi.fn(),
    fillText: (text: string, x: number, y: number) => { painted.push({ text, x, y }) },
  })
  ctx.canvas.width = 800
  return { ctx, painted }
}
function resolveEndpoints() {
  const graph = data()
  graph.nodes.forEach((node, index) => { node.x = 120 + index * 160; node.y = 150 + index % 2 * 100 })
  for (const link of graph.links) {
    link.source = graph.nodes.find(node => node.id === link.from)!; link.target = graph.nodes.find(node => node.id === link.to)!
  }
  return graph
}
function valueOf<T>(value: T | ((input: GraphLink) => T) | undefined, input: GraphLink): T | undefined {
  return typeof value === 'function' ? (value as (input: GraphLink) => T)(input) : value
}

it('configures forces once per topology, pauses hidden canvases and pins settled nodes', () => {
  const input = fixture(); const view = render(<GraphCanvas {...input} />)
  act(() => { props().onEngineTick?.(); props().onEngineTick?.() })
  expect(physics.reheats).toBe(1); expect(physics.forces.has('isolated')).toBe(true)
  const graph = resolveEndpoints()
  const isolated = physics.forces.get('isolated') as ForceRadial<GraphNode>
  expect(isolated.strength()(graph.nodes[3]!, 3, graph.nodes)).toBe(0.2)
  expect(isolated.strength()(graph.nodes[0]!, 0, graph.nodes)).toBe(0)
  expect(isolated.strength()({ id: id('stale'), x: 0, y: 0 }, 4, graph.nodes)).toBe(0)
  const links = physics.forces.get('link') as ForceLink<GraphNode, GraphLink>
  expect(links.id()(graph.nodes[0]!, 0, graph.nodes)).toBe(id('0'))
  act(() => { props().onEngineStop?.() })
  expect(graph.nodes.every(node => node.fx === node.x && node.fy === node.y)).toBe(true)
  view.rerender(<GraphCanvas {...input} active={false} />)
  expect(physics.paused).toBe(true)
  act(() => { props().onEngineStop?.() })
  view.rerender(<GraphCanvas {...input} available={false} />)
  expect(data()).toBe(graph)
  act(() => { props().onEngineStop?.() })
  view.rerender(<GraphCanvas {...input} nodes={[]} relations={[]} visible={[]} />)
  act(() => { props().onEngineTick?.(); props().onEngineStop?.() })
  expect(physics.reheats).toBe(2)
})

it('draws visible labels and pointer targets while keeping unsupported or hidden endpoints out', () => {
  const input = fixture(); render(<GraphCanvas {...input} selectedRelation={relationKey(input.relations[0]!.value)} />)
  const graph = resolveEndpoints(); const { ctx, painted } = canvas()
  const nodeDraw = props().nodeCanvasObject
  if (typeof nodeDraw !== 'function') throw new Error('缺少节点绘制器')
  graph.nodes.forEach((node) => { nodeDraw(node, ctx, 1) })
  props().onRenderFramePost?.(ctx, 1)
  expect(painted.some(label => label.text.includes('…'))).toBe(true)
  expect(painted.some(label => label.text === '关联0')).toBe(true)
  props().nodePointerAreaPaint?.(graph.nodes[0]!, 'red', ctx, 1)
  for (const link of graph.links) props().linkPointerAreaPaint?.(link, 'red', ctx, 1)
  expect(ctx.bezierCurveTo).toHaveBeenCalled(); expect(ctx.quadraticCurveTo).toHaveBeenCalled()
  expect(ctx.fillRect).toHaveBeenCalled()
  const link = graph.links[0]!
  expect(valueOf(props().linkColor, link)).toBe('blue')
  expect(valueOf(props().linkWidth, link)).toBe(2)
  expect(valueOf(props().linkLineDash, graph.links[1]!)).toEqual([5, 4])
  expect(valueOf(props().linkLineDash, link)).toBeNull()
  expect(valueOf(props().linkCurvature, link)).toBe(link.curve)
  expect(valueOf(props().linkDirectionalArrowLength, link)).toBe(5)
  expect(valueOf(props().linkDirectionalArrowColor, link)).toBe('blue')
  const nodeLabel = props().nodeLabel; const linkLabel = props().linkLabel; const mode = props().nodeCanvasObjectMode
  expect(typeof nodeLabel === 'function' && nodeLabel(graph.nodes[0]!)).toBe('')
  expect(typeof linkLabel === 'function' && linkLabel(link)).toBe('')
  expect(typeof mode === 'function' && mode(graph.nodes[0]!)).toBe('replace')
  const stale: GraphNode = { id: id('old-node'), x: 0, y: 0 }
  nodeDraw(stale, ctx, 1)
  props().nodePointerAreaPaint?.(stale, 'red', ctx, 1)
  props().linkPointerAreaPaint?.({ ...link, source: id('pending'), target: id('pending') }, 'red', ctx, 1)
})

it('colors equally supported entities by type and updates the color without moving the node', () => {
  const input = fixture()
  input.nodes = input.nodes.map((node, index) => ({ ...node,
    entity: { ...node.entity, type: index === 0 ? 'person' : 'organization' } }))
  const view = render(<GraphCanvas {...input} />)
  const graph = resolveEndpoints(); const { ctx } = canvas()
  const draw = props().nodeCanvasObject
  if (typeof draw !== 'function') throw new Error('缺少节点绘制器')
  draw(graph.nodes[0]!, ctx, 1)
  const person = ctx.fillStyle
  draw(graph.nodes[1]!, ctx, 1)
  expect(ctx.fillStyle).not.toBe(person)
  graph.nodes[0]!.fx = graph.nodes[0]!.x
  view.rerender(<GraphCanvas {...input} nodes={input.nodes.map((node, index) => index === 0 ?
    { ...node, entity: { ...node.entity, type: 'project' } } : node)} />)
  const updated = props().nodeCanvasObject
  if (typeof updated !== 'function') throw new Error('缺少节点绘制器')
  updated(graph.nodes[0]!, ctx, 1)
  expect(ctx.fillStyle).not.toBe(person)
  expect(data().nodes[0]).toBe(graph.nodes[0])
  expect(graph.nodes[0]!.fx).toBe(graph.nodes[0]!.x)
})

it('selects painted captions before underlying nodes, links or background and clears blank space', () => {
  const input = fixture(); const view = render(<GraphCanvas {...input} selectedRelation={relationKey(input.relations[0]!.value)} />)
  const graph = resolveEndpoints(); const { ctx, painted } = canvas()
  props().onRenderFramePost?.(ctx, 1)
  const nodeLabel = painted.find(label => label.text === '乙')!
  const edgeLabel = painted.find(label => label.text === '关联0')!
  const event = (label: { x: number; y: number }) => new MouseEvent('click', { clientX: label.x, clientY: label.y })
  act(() => { props().onNodeClick?.(graph.nodes[0]!, event(nodeLabel)) })
  expect(input.onEntity).toHaveBeenLastCalledWith(id('1'))
  act(() => { props().onLinkClick?.(graph.links[1]!, event(edgeLabel)) })
  expect(input.onRelation).toHaveBeenLastCalledWith(input.relations[0]!.value)
  act(() => { props().onBackgroundClick?.(event(nodeLabel)) })
  expect(input.onClear).not.toHaveBeenCalled()
  act(() => { props().onBackgroundClick?.(new MouseEvent('click', { clientX: 799, clientY: 499 })) })
  expect(input.onClear).toHaveBeenCalledOnce()
  act(() => { props().onNodeClick?.(graph.nodes[2]!, new MouseEvent('click')) })
  expect(input.onEntity).toHaveBeenLastCalledWith(id('2'))
  act(() => { props().onLinkClick?.(graph.links[1]!, new MouseEvent('click')) })
  expect(input.onRelation).toHaveBeenLastCalledWith(input.relations[1]!.value)
  view.rerender(<GraphCanvas {...input} nodes={[]} relations={[]} visible={[]} />)
  act(() => { props().onBackgroundClick?.(event(edgeLabel)) })
  expect(input.onClear).toHaveBeenCalledTimes(2)
})

it('supports keyboard navigation, hover, touch isolation and connected dragging without losing anchors', () => {
  const input = fixture(); const view = render(<GraphCanvas {...input} />)
  const graph = resolveEndpoints(); const host = screen.getByRole('group', { name: en['view.graph'] })
  fireEvent.focus(host); fireEvent.keyDown(host, { key: 'ArrowRight' }); fireEvent.keyDown(host, { key: 'Enter' })
  expect(input.onEntity).toHaveBeenLastCalledWith(id('1'))
  const { ctx } = canvas(); const draw = props().nodeCanvasObject
  if (typeof draw === 'function') draw(graph.nodes[1]!, ctx, 1)
  props().onRenderFramePost?.(ctx, 1)
  fireEvent.keyDown(host, { key: 'ArrowUp' }); fireEvent.keyDown(host, { key: 'ArrowLeft' }); fireEvent.keyDown(host, { key: 'ArrowDown' })
  fireEvent.keyDown(host, { key: 'Home' }); fireEvent.keyDown(host, { key: 'Escape' }); expect(input.onClear).toHaveBeenCalled()
  fireEvent.blur(host)
  act(() => { props().onNodeHover?.(graph.nodes[0]!, null); props().onLinkHover?.(graph.links[0]!, null) })
  act(() => { props().onNodeHover?.(null, graph.nodes[0]!); props().onLinkHover?.(null, graph.links[0]!) })
  fireEvent.pointerDown(host, { pointerType: 'touch' }); fireEvent.pointerMove(host, { pointerType: 'touch' })
  act(() => { props().onNodeHover?.(graph.nodes[0]!, null); props().onLinkHover?.(graph.links[0]!, null) })
  fireEvent.pointerLeave(host); fireEvent.wheel(host)
  graph.nodes.forEach((node) => { node.fx = node.x; node.fy = node.y })
  act(() => {
    props().onNodeDrag?.(graph.nodes[0]!, { x: 1, y: 2 }); props().onNodeDrag?.(graph.nodes[0]!, { x: 1, y: 2 }); props().onEngineStop?.()
  })
  expect(graph.nodes[1]!.fx).toBeUndefined(); expect(graph.nodes[3]!.fx).toBe(graph.nodes[3]!.x)
  expect(physics.forces.has('x')).toBe(true)
  const x = physics.forces.get('x') as ForceX<GraphNode>
  const y = physics.forces.get('y') as ForceY<GraphNode>
  expect(x.x()(graph.nodes[3]!, 3, graph.nodes)).toBe(graph.nodes[3]!.x)
  expect(y.y()(graph.nodes[3]!, 3, graph.nodes)).toBe(graph.nodes[3]!.y)
  expect(x.x()(graph.nodes[0]!, 0, graph.nodes)).toBe(graph.nodes[0]!.x)
  expect(y.y()(graph.nodes[0]!, 0, graph.nodes)).toBe(graph.nodes[0]!.y)
  const arriving: GraphNode = { id: id('new-after-drag'), x: 10, y: 20 }
  expect(x.x()(arriving, 4, [...graph.nodes, arriving])).toBe(10)
  expect(y.y()(arriving, 4, [...graph.nodes, arriving])).toBe(20)
  act(() => { props().onNodeDragEnd?.(graph.nodes[0]!, { x: 1, y: 2 }) })
  expect(graph.nodes[0]!.fx).toBe(graph.nodes[0]!.x)
  view.rerender(<GraphCanvas {...input} locate={{ id: id('0'), request: 1 }} selectedEntity={id('0')} detailsOpen />)
  view.rerender(<GraphCanvas {...input} locate={{ id: id('missing'), request: 2 }} searching matchedNodes={[id('1')]} />)
  fireEvent.click(screen.getByRole('button', { name: en.zoomOut }))
})

it('keeps labels usable on mouse and touch, follows selection into the inspector safe area and respects reduced motion', () => {
  const input = fixture(); const view = render(<GraphCanvas {...input} />)
  const graph = resolveEndpoints(); const { ctx, painted } = canvas()
  const host = screen.getByRole('group', { name: en['view.graph'] })
  host.style.setProperty('--graph-inspector-width', '200px')
  graph.nodes[0]!.x = 740
  view.rerender(<GraphCanvas {...input} selectedEntity={id('0')} detailsOpen />)
  props().onRenderFramePost?.(ctx, 1)
  const caption = painted.find(label => label.text === '乙')!
  fireEvent.pointerMove(host, { pointerType: 'mouse', clientX: caption.x, clientY: caption.y })
  act(() => { props().onNodeHover?.(graph.nodes[2]!, null); props().onLinkHover?.(graph.links[1]!, null) })
  fireEvent.pointerMove(host, { pointerType: 'mouse', clientX: 799, clientY: 499 })
  fireEvent.pointerLeave(host)
  view.rerender(<GraphCanvas {...input} selectedRelation={relationKey(input.relations[0]!.value)} />)
  props().onRenderFramePost?.(ctx, 1)
  const edgeCaption = painted.find(label => label.text === '关联0')!
  fireEvent.pointerMove(host, { pointerType: 'mouse', clientX: edgeCaption.x, clientY: edgeCaption.y })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  act(() => { props().onNodeDrag?.(graph.nodes[3]!, { x: 1, y: 2 }) })
  expect(physics.forces.size).toBe(0)
  act(() => { props().onNodeDragEnd?.(graph.nodes[3]!, { x: 1, y: 2 }) })
  view.rerender(<GraphCanvas {...input} locate={{ id: id('0'), request: 3 }} />)
  fireEvent.keyDown(host, { key: 'Home' })
  view.rerender(<GraphCanvas {...input} visible={[]} />)
  fireEvent.keyDown(host, { key: 'ArrowDown' })
  fireEvent.keyDown(host, { key: 'Enter' })
})

it('draws muted search context, unresolved edges and missing renderer rows conservatively', () => {
  const input = fixture(); const view = render(<GraphCanvas {...input} searching matchedNodes={[id('1')]} />)
  const graph = resolveEndpoints(); const { ctx } = canvas()
  const draw = props().nodeCanvasObject
  if (typeof draw !== 'function') throw new Error('缺少绘制回调')
  draw(graph.nodes[0]!, ctx, 0.1); draw(graph.nodes[1]!, ctx, 10)
  props().nodePointerAreaPaint?.(graph.nodes[3]!, 'red', ctx, 1)
  const link = graph.links[0]!
  expect(valueOf(props().linkColor, link)).toBe('silver')
  expect(valueOf(props().linkDirectionalArrowColor, link)).toBe('silver')
  expect(valueOf(props().linkDirectionalArrowLength, link)).toBe(3.5)
  expect(valueOf(props().linkWidth, link)).toBe(1)
  view.rerender(<GraphCanvas {...input} />)
  expect(valueOf(props().linkColor, link)).toBe('gray')
  expect(valueOf(props().linkDirectionalArrowColor, link)).toBe('gray')
  view.rerender(<GraphCanvas {...input} matchedLinks={[link.key]} />)
  link.source = link.from
  props().onRenderFramePost?.(ctx, 1)
  view.rerender(<GraphCanvas {...input} visible={[id('0')]} />)
  props().onRenderFramePost?.(ctx, 1)
  view.rerender(<GraphCanvas {...input} nodes={[]} relations={[]} available={false} />)
  props().onRenderFramePost?.(ctx, 1)
  view.rerender(<GraphCanvas {...input} relations={[]} matchedLinks={[link.key]} available={false} />)
  link.source = graph.nodes[0]!
  props().onRenderFramePost?.(ctx, 1)
  const ghost: GraphLink = { ...link, key: 'no-current-row', source: graph.nodes[0]!, target: graph.nodes[1]! }
  act(() => { props().onLinkClick?.(ghost, new MouseEvent('click')) })
  expect(input.onRelation).not.toHaveBeenCalled()
})

it('draws an independently focused node and unmatched edges while keeping an already visible selection in place', () => {
  const input = fixture(); const view = render(<GraphCanvas {...input} selectedEntity={id('0')} detailsOpen />)
  const graph = resolveEndpoints(); const host = screen.getByRole('group', { name: en['view.graph'] })
  host.style.setProperty('--graph-inspector-width', '200px')
  graph.nodes[0]!.x = 120
  view.rerender(<GraphCanvas {...input} selectedEntity={id('1')} detailsOpen />)
  fireEvent.focus(host); fireEvent.keyDown(host, { key: 'ArrowRight' })
  const { ctx } = canvas(); const draw = props().nodeCanvasObject
  if (typeof draw === 'function') draw(graph.nodes[2]!, ctx, 1)
  const link = graph.links[2]!
  expect(valueOf(props().linkColor, link)).toBe('silver')
  expect(valueOf(props().linkDirectionalArrowColor, link)).toBe('silver')
  view.rerender(<GraphCanvas {...input} selectedEntity={id('0')} matchedNodes={[id('3')]} />)
  props().onRenderFramePost?.(ctx, 1)
  view.rerender(<GraphCanvas {...input} visible={[id('not-yet-rendered')]} />)
  fireEvent.keyDown(host, { key: 'ArrowRight' })
  expect(screen.getByRole('status').textContent).toBe('')
})

it('waits for a real layout before fitting and tolerates a queued engine callback after unmount', () => {
  surfaceControl.immediate = false
  const input = fixture(); const view = render(<GraphCanvas {...input} locate={{ id: id('0'), request: 1 }} />)
  const host = screen.getByRole('group', { name: en['view.graph'] })
  fireEvent.keyDown(host, { key: 'Home' })
  expect(screen.queryByTestId('engine')).toBeNull()
  act(() => { surfaceControl.publish({ width: 800, height: 500, palette: { person: 'blue', organization: 'green', project: 'purple',
    product: 'teal', tool: 'orange', resource: 'coral', concept: 'magenta', unclassified: 'gray',
    ink: 'black', background: 'white', edge: 'gray', faintEdge: 'silver', accent: 'blue' } }) })
  act(() => { props().onEngineStop?.() })
  const callbacks = props(); const { ctx } = canvas()
  view.unmount()
  act(() => { callbacks.onEngineTick?.(); callbacks.onRenderFramePost?.(ctx, 1); callbacks.onZoom?.({ k: 1, x: 0, y: 0 })
    callbacks.onBackgroundClick?.(new MouseEvent('click')) })
  expect(input.onClear).toHaveBeenCalled()
})
