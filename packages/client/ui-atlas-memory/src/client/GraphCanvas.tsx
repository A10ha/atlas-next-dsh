/** 力导向画布适配器；缓存模拟对象，相机与领域投影分别更新。 @module */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import ForceGraph2D, { type ForceGraphMethods } from 'react-force-graph-2d'
import { forceCollide, forceLink, forceManyBody, forceRadial, forceX, forceY } from 'd3-force'
import { DOCUMENT_ZOOM, ZoomControls } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AtlasEntityId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryPageProps } from './MemoryPage.tsx'
import { fitCamera, reconcileGraph, relationKey, type CanvasGraph, type EntityNode, type EntityLink, type GraphNode, type GraphLink } from './graph-model.ts'
import { observeCanvasSurface, readCanvasObstacles, type CanvasSurface } from './canvas-surface.ts'
import { nodeLabelPositions, placeLabels, relationLabelPositions, type LabelRect, type LabelRequest } from './graph-labels.ts'
import { releaseConnectedNodes } from './graph-motion.ts'
import { entityTypes } from './entity-ui.ts'
import palette from './EntityType.module.css'
import css from './EntityView.module.css'

/** 画布只接收当前投影与显示状态，不查询或修改领域数据。 */
export interface GraphCanvasProps {
  nodes: readonly EntityNode[]
  relations: readonly EntityLink[]
  visible: readonly AtlasEntityId[]
  matchedNodes: readonly AtlasEntityId[]
  matchedLinks: readonly string[]
  searching: boolean
  selectedEntity: AtlasEntityId | null
  selectedRelation: string | null
  locate: { id: AtlasEntityId; request: number } | null
  active: boolean
  available: boolean
  compact?: boolean
  detailsOpen: boolean
  onEntity(this: void, id: AtlasEntityId): void
  onRelation(this: void, relation: EntityLink['value']): void
  onClear(this: void): void
  t: MemoryPageProps['t']
}

/**
 * Canvas 尺寸仅服务绘图缓冲，CSS 始终拥有布局；观察器随本画布释放。
 * @param props 同修订投影、显示集合与选择操作。
 * @returns 支持指针缩放、节点拖动和键盘定位的画布。
 */
export function GraphCanvas({ nodes, relations, visible, matchedNodes, matchedLinks, searching, selectedEntity,
  selectedRelation, locate, active, available, detailsOpen, compact = false, onEntity, onRelation, onClear, t }: GraphCanvasProps) {
  const host = useRef<HTMLDivElement>(null)
  const engine = useRef<ForceGraphMethods<GraphNode, GraphLink> | undefined>(undefined)
  const previous = useRef<CanvasGraph>({ nodes: [], links: [] })
  const data = useMemo(() => {
    if (available) previous.current = reconcileGraph(previous.current, nodes.map(node => node.entity), relations.map(row => row.value))
    return previous.current
  }, [nodes, relations, available])
  const [surface, setSurface] = useState<CanvasSurface | null>(null)
  const [zoom, setZoom] = useState(1)
  const [hovered, setHovered] = useState<AtlasEntityId | null>(null)
  const [hoveredLink, setHoveredLink] = useState<string | null>(null)
  const [dragged, setDragged] = useState<AtlasEntityId | null>(null)
  const [cursor, setCursor] = useState<AtlasEntityId | null>(null)
  const [focused, setFocused] = useState(false)
  const [fitted, setFitted] = useState(false)
  const configured = useRef<CanvasGraph | null>(null)
  const initialFit = useRef(true)
  const lastFit = useRef<{ x: number; y: number; zoom: number } | null>(null)
  const pointer = useRef('mouse')
  const dragging = useRef<AtlasEntityId | null>(null)
  const labelSlots = useRef(new Map<string, number>())
  const labelHits = useRef(new Map<string, LabelRect>())
  const captionRects = useRef(new Map<string, LabelRect>())
  const pointerCaption = useRef<string | null>(null)
  const help = useId()
  const nodeMap = useMemo(() => new Map(nodes.map(node => [node.entity.id, node])), [nodes])
  const linkMap = useMemo(() => new Map(relations.map(row => [relationKey(row.value), row])), [relations])
  const visibleIds = useMemo(() => new Set(visible), [visible])
  const activeCursor = cursor !== null && visibleIds.has(cursor) ? cursor : null
  const cursorEntity = activeCursor === null ? undefined : nodeMap.get(activeCursor)?.entity
  const matches = new Set(matchedNodes); const linkMatches = new Set(matchedLinks)
  const selectedIds = new Set<AtlasEntityId>(selectedEntity === null ? [] : [selectedEntity])
  const edge = selectedRelation === null ? undefined : linkMap.get(selectedRelation)?.value
  if (edge !== undefined) { selectedIds.add(edge.from); selectedIds.add(edge.to) }
  const attentionNode = dragged ?? selectedEntity ?? (selectedRelation === null ? hovered ?? (focused ? activeCursor : null) : null)
  const attentionLink = selectedRelation ?? (attentionNode === null ? hoveredLink : null)
  const highlightedLinks = new Set<string>()
  const emphasis = new Set(selectedIds)
  if (attentionNode !== null) emphasis.add(attentionNode)
  for (const row of relations) if (relationKey(row.value) === attentionLink ||
    (attentionNode !== null && (row.value.from === attentionNode || row.value.to === attentionNode))) {
    highlightedLinks.add(relationKey(row.value)); emphasis.add(row.value.from); emphasis.add(row.value.to)
  }
  const hasAttention = attentionNode !== null || attentionLink !== null
  const rightInset = (): number => Number.parseFloat(getComputedStyle(host.current as HTMLDivElement)
    .getPropertyValue('--graph-inspector-width')) || 0
  const duration = (): number => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200
  const graphApi = (): ForceGraphMethods<GraphNode, GraphLink> | null => engine.current ?? null
  const captionAt = (clientX: number, clientY: number): string | null => {
    const origin = host.current?.getBoundingClientRect()
    if (origin === undefined) return null
    const x = clientX - origin.x; const y = clientY - origin.y
    return Array.from(captionRects.current).find(([, rect]) =>
      x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)?.[0] ?? null
  }
  const selectCaption = (event: MouseEvent): boolean => {
    const key = captionAt(event.clientX, event.clientY)
    if (key === null) return false
    const node = data.nodes.find(item => `n:${item.id}` === key)
    if (node !== undefined) { onEntity(node.id); return true }
    const link = linkMap.get(key.slice(2))
    if (link !== undefined) { onRelation(link.value); return true }
    return false
  }
  const fit = (animation = duration()): void => {
    const api = graphApi()
    if (api === null || surface === null) return
    const camera = fitCamera(data.nodes.filter(node => visibleIds.has(node.id)), surface.width, surface.height, rightInset())
    initialFit.current = false; lastFit.current = camera
    api.centerAt(camera.x, camera.y, animation); api.zoom(camera.zoom, animation)
  }
  const locateNode = (node: GraphNode): void => {
    const api = graphApi()
    if (api === null) return
    const scale = Math.max(1, api.zoom())
    initialFit.current = false; lastFit.current = null
    api.centerAt(node.x + rightInset() / (2 * scale), node.y, duration()); api.zoom(scale, duration())
  }
  useEffect(() => observeCanvasSurface(host.current as HTMLDivElement, setSurface), [])
  const ready = surface !== null && surface.width > 0 && surface.height > 0
  const configureForces = (): void => {
    const api = graphApi()
    if (api === null || configured.current === data) return
    configured.current = data
    api.d3Force('center', null)
    api.d3Force('charge', forceManyBody<GraphNode>().strength(-150))
    api.d3Force('link', forceLink<GraphNode, GraphLink>(data.links).id(node => node.id).distance(110).strength(0.3))
    api.d3Force('collision', forceCollide<GraphNode>(28).iterations(2))
    api.d3Force('x', forceX(0).strength(0.08)); api.d3Force('y', forceY(0).strength(0.08))
    api.d3Force('isolated', forceRadial<GraphNode>(220).strength(node => nodeMap.get(node.id)?.degree === 0 ? 0.2 : 0))
    api.d3ReheatSimulation()
    if (compact && initialFit.current) fit(0)
  }
  useEffect(() => {
    if (active && ready) engine.current?.resumeAnimation()
    else engine.current?.pauseAnimation()
  }, [active, ready])
  useEffect(() => {
    if (locate !== null) {
      const node = data.nodes.find(item => item.id === locate.id)
      if (node !== undefined) locateNode(node)
    }
  }, [locate, ready])
  useEffect(() => {
    const node = data.nodes.find(item => item.id === selectedEntity)
    const api = graphApi()
    if (!detailsOpen || node === undefined || api === null || surface === null || rightInset() === 0) return
    const point = api.graph2ScreenCoords(node.x, node.y)
    if (point.x > surface.width - rightInset() - 24) {
      initialFit.current = false; lastFit.current = null
      api.centerAt(node.x + rightInset() / (2 * api.zoom()), node.y, duration())
    }
  }, [selectedEntity, detailsOpen])
  const radius = (node: GraphNode): number => Math.min(12, 5 + Math.log2((nodeMap.get(node.id)?.degree ?? 0) + 1) * 2)
  const drawnRadius = (node: GraphNode, scale: number): number => Math.max(3 / scale, Math.min(radius(node), 18 / scale))
  const tonedDown = (id: AtlasEntityId): boolean => hasAttention ? !emphasis.has(id) : searching && !matches.has(id)
  const highlightLink = (link: GraphLink): boolean => highlightedLinks.has(link.key) || (!hasAttention && linkMatches.has(link.key))
  const mutedLink = (link: GraphLink): boolean => hasAttention ? !highlightedLinks.has(link.key) : searching && !linkMatches.has(link.key)
  const drawNode = (node: GraphNode, ctx: CanvasRenderingContext2D, scale: number, drawingSurface: CanvasSurface): void => {
    const item = nodeMap.get(node.id)
    if (item === undefined) return
    const r = drawnRadius(node, scale)
    ctx.save(); ctx.globalAlpha = tonedDown(node.id) ? 0.2 : 1
    ctx.beginPath(); ctx.arc(node.x, node.y, r, 0, Math.PI * 2)
    ctx.fillStyle = drawingSurface.palette[item.entity.type ?? 'unclassified']; ctx.fill()
    const primary = selectedIds.has(node.id) || attentionNode === node.id || (focused && activeCursor === node.id)
    if (primary || (hasAttention && emphasis.has(node.id)) || matches.has(node.id)) {
      ctx.beginPath(); ctx.arc(node.x, node.y, r + 4 / scale, 0, Math.PI * 2)
      ctx.strokeStyle = drawingSurface.palette.accent; ctx.lineWidth = (primary ? 2.5 : 1) / scale; ctx.stroke()
    }
    ctx.restore()
  }
  const drawLabels = (ctx: CanvasRenderingContext2D, scale: number): void => {
    const api = graphApi()
    if (api === null || surface === null) return
    ctx.save(); const density = ctx.canvas.width / surface.width; ctx.setTransform(density, 0, 0, density, 0, 0)
    const requests: LabelRequest[] = []
    const obstacles = readCanvasObstacles(host.current as HTMLDivElement)
    type Caption = { text: string; kind: 'node' | 'link'; strong: boolean; muted: boolean; x: number; y: number }
    const captions = new Map<string, Caption>()
    const fitText = (text: string, width: number): string => {
      if (ctx.measureText(text).width <= width) return text
      const letters = Array.from(text)
      while (letters.length > 1 && ctx.measureText(letters.join('') + '…').width > width) letters.pop()
      return letters.join('') + '…'
    }
    const visibleNodes = data.nodes.filter(node => visibleIds.has(node.id))
    for (const node of visibleNodes) {
      const item = nodeMap.get(node.id)
      if (item === undefined) continue
      const point = api.graph2ScreenCoords(node.x, node.y); const r = drawnRadius(node, scale) * scale
      obstacles.push({ x: point.x - r - 2, y: point.y - r - 2, width: r * 2 + 4, height: r * 2 + 4 })
      const strong = selectedIds.has(node.id) || node.id === attentionNode || (focused && node.id === activeCursor)
      ctx.font = strong ? '500 13px system-ui' : '12px system-ui'
      const text = fitText(item.entity.name, strong ? 190 : 148); const width = ctx.measureText(text).width + 8
      const key = `n:${node.id}`
      captions.set(key, { text, kind: 'node', strong, muted: tonedDown(node.id), ...point })
      requests.push({ key, priority: strong ? 600 : hasAttention && emphasis.has(node.id) ? 500 :
        matches.has(node.id) ? 400 : 100 + Math.min(item.degree, 20), positions: nodeLabelPositions(point.x, point.y, r, width, 19) })
    }
    for (const link of data.links) {
      if (!visibleIds.has(link.from) || !visibleIds.has(link.to) || typeof link.source !== 'object' || typeof link.target !== 'object') continue
      const strong = highlightLink(link)
      if (!strong && !compact) continue
      const item = linkMap.get(link.key)
      if (item === undefined) continue
      ctx.font = '11px system-ui'
      const text = fitText(item.value.label, 180); const width = ctx.measureText(text).width + 12
      const from = api.graph2ScreenCoords(link.source.x, link.source.y); const to = api.graph2ScreenCoords(link.target.x, link.target.y)
      const key = `e:${link.key}`
      captions.set(key, { text, kind: 'link', strong, muted: false, ...from })
      requests.push({ key, priority: 450, positions: relationLabelPositions(from, to, link.curve, width, 19) })
    }
    const labelTop = compact ? 8 : 58
    const placements = placeLabels(requests, { x: 8, y: labelTop, width: surface.width - rightInset() - 16,
      height: surface.height - labelTop - 52 }, obstacles, labelSlots.current)
    labelSlots.current = new Map(placements.map(label => [label.key, label.slot])); labelHits.current.clear()
    captionRects.current = new Map(placements.map(label => [label.key, label.rect]))
    for (const { key, rect } of placements) {
      const caption = captions.get(key) as Caption
      labelHits.current.set(key, { ...rect, x: rect.x - caption.x, y: rect.y - caption.y })
      ctx.globalAlpha = caption.muted ? 0.72 : 1
      if (caption.kind === 'link') {
        ctx.fillStyle = surface.palette.background; ctx.beginPath(); ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 4); ctx.fill()
        ctx.strokeStyle = surface.palette.accent; ctx.lineWidth = 0.6; ctx.stroke()
      }
      ctx.font = caption.kind === 'link' ? '11px system-ui' : caption.strong ? '500 13px system-ui' : '12px system-ui'
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.strokeStyle = surface.palette.background; ctx.lineWidth = 3
      ctx.strokeText(caption.text, rect.x + rect.width / 2, rect.y + rect.height / 2)
      ctx.fillStyle = caption.strong ? surface.palette.accent : surface.palette.ink
      ctx.fillText(caption.text, rect.x + rect.width / 2, rect.y + rect.height / 2)
    }
    ctx.restore()
  }
  return <div className={css.canvasLayer} data-active={active}>
    <div className={css.canvas} ref={host} data-entity-canvas role="group" tabIndex={active ? 0 : -1}
      aria-label={t('view.graph')} aria-describedby={help} onFocus={() => { setFocused(true) }} onBlur={() => { setFocused(false) }}
      onPointerDownCapture={(event) => { pointer.current = event.pointerType; initialFit.current = false }}
      onPointerMoveCapture={(event) => {
        pointer.current = event.pointerType
        pointerCaption.current = captionAt(event.clientX, event.clientY)
        if (event.pointerType === 'touch' || pointerCaption.current === null) return
        const key = pointerCaption.current
        const node = data.nodes.find(item => `n:${item.id}` === key)
        setHovered(node?.id ?? null); setHoveredLink(node === undefined ? key.slice(2) : null)
      }}
      onPointerLeave={() => { pointerCaption.current = null; setHovered(null); setHoveredLink(null) }}
      onWheelCapture={() => { initialFit.current = false }} onKeyDown={(event) => {
        if (event.key === 'Escape') { onClear(); return }
        if (event.key === 'Home') { event.preventDefault(); fit() }
        if (event.key === 'Enter' && activeCursor !== null) { event.preventDefault(); onEntity(activeCursor) }
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && visible.length > 0) {
          event.preventDefault()
          const first = visible[0] as AtlasEntityId
          const index = visible.indexOf(activeCursor ?? selectedEntity ?? first)
          const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
          const id = visible[(index + step + visible.length) % visible.length] as AtlasEntityId
          setCursor(id); const node = data.nodes.find(item => item.id === id)
          if (node !== undefined) locateNode(node)
        }
      }}>
      <span className={css.palette} aria-hidden="true">{([...entityTypes, 'ink', 'background', 'edge', 'faintEdge', 'accent'] as const)
        .map(tone => <i className={`${palette.tone} ${palette.sample}`} data-entity-type={tone} data-canvas-tone={tone} key={tone} />)}</span>
      {ready && <ForceGraph2D<GraphNode, GraphLink> ref={engine} graphData={data} width={surface.width} height={surface.height}
        backgroundColor={surface.palette.background} nodeLabel={() => ''} linkLabel={() => ''}
        nodeCanvasObject={(node, ctx, scale) => { drawNode(node, ctx, scale, surface) }} nodeCanvasObjectMode={() => 'replace'}
        nodeVisibility={node => visibleIds.has(node.id)} linkVisibility={link => visibleIds.has(link.from) && visibleIds.has(link.to)}
        nodePointerAreaPaint={(node, color, ctx, scale) => {
          ctx.fillStyle = color; ctx.beginPath()
          ctx.arc(node.x, node.y, Math.max(drawnRadius(node, scale), 14 / scale), 0, Math.PI * 2); ctx.fill()
          const rect = labelHits.current.get(`n:${node.id}`)
          if (rect !== undefined) ctx.fillRect(node.x + rect.x / scale, node.y + rect.y / scale, rect.width / scale, rect.height / scale)
        }}
        linkColor={link => highlightLink(link) ? surface.palette.accent :
          mutedLink(link) ? surface.palette.faintEdge : surface.palette.edge}
        linkWidth={link => highlightLink(link) ? 2 : 1} linkCurvature={link => link.curve}
        linkLineDash={link => linkMap.get(link.key)?.candidate === true ? [5, 4] : null}
        linkPointerAreaPaint={(link, color, ctx, scale) => {
          if (typeof link.source !== 'object' || typeof link.target !== 'object') return
          const from = link.source; const to = link.target
          ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 8 / scale; ctx.beginPath(); ctx.moveTo(from.x, from.y)
          if (link.from === link.to) ctx.bezierCurveTo(from.x, from.y - link.curve * 70,
            from.x + link.curve * 70, from.y, from.x, from.y)
          else ctx.quadraticCurveTo((from.x + to.x) / 2 + (to.y - from.y) * link.curve,
            (from.y + to.y) / 2 - (to.x - from.x) * link.curve, to.x, to.y)
          ctx.stroke()
          const rect = labelHits.current.get(`e:${link.key}`)
          if (rect !== undefined) ctx.fillRect(from.x + rect.x / scale, from.y + rect.y / scale, rect.width / scale, rect.height / scale)
        }}
        linkDirectionalArrowLength={link => (highlightLink(link) ? 5 : 3.5) / zoom}
        linkDirectionalArrowColor={link => highlightLink(link) ? surface.palette.accent :
          mutedLink(link) ? surface.palette.faintEdge : surface.palette.edge} linkDirectionalArrowRelPos={0.76}
        warmupTicks={100} cooldownTicks={160} d3VelocityDecay={0.22} minZoom={DOCUMENT_ZOOM.minimum} maxZoom={DOCUMENT_ZOOM.maximum}
        onEngineTick={configureForces} onRenderFramePost={drawLabels}
        onNodeClick={(node, event) => { if (!selectCaption(event)) onEntity(node.id) }}
        onLinkClick={(link, event) => {
          if (selectCaption(event)) return
          const row = linkMap.get(link.key); if (row !== undefined) onRelation(row.value)
        }}
        onBackgroundClick={(event) => { if (!selectCaption(event)) onClear() }}
        onNodeHover={(node) => { if (pointer.current !== 'touch' && pointerCaption.current === null) setHovered(node?.id ?? null) }}
        onLinkHover={(link) => { if (pointer.current !== 'touch' && pointerCaption.current === null) setHoveredLink(link?.key ?? null) }}
        onNodeDrag={(node) => {
          if (dragging.current === node.id) return
          dragging.current = node.id; setDragged(node.id); setFitted(false); initialFit.current = false; lastFit.current = null
          if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
          const anchors = releaseConnectedNodes(data, node.id)
          engine.current?.d3Force('x', forceX<GraphNode>(item => anchors.get(item.id)?.x ?? item.x).strength(0.04))
          engine.current?.d3Force('y', forceY<GraphNode>(item => anchors.get(item.id)?.y ?? item.y).strength(0.04))
        }}
        onNodeDragEnd={(node) => { node.fx = node.x; node.fy = node.y; dragging.current = null; setDragged(null) }}
        onZoom={({ k }) => {
          setZoom(k); const center = engine.current?.centerAt(); const saved = lastFit.current
          setFitted(saved !== null && center !== undefined && Math.abs(saved.zoom - k) < 0.001 &&
            Math.abs(saved.x - center.x) < 0.1 && Math.abs(saved.y - center.y) < 0.1)
        }} onEngineStop={() => {
          if (!active || !available || data.nodes.length === 0 || dragging.current !== null) return
          for (const node of data.nodes) { node.fx = node.x; node.fy = node.y }
          if (initialFit.current) fit()
        }} />}
    </div>
    <span className={css.screenReader} role="status">{cursorEntity === undefined ? '' :
      `${cursorEntity.name} · ${t(`entity.type.${cursorEntity.type ?? 'unclassified'}`)}`}</span>
    <p id={help} className={compact ? css.screenReader : css.gestureHint}>{t('graphGestures')}</p>
    <ZoomControls className={css.zoom} zoom={zoom} visible labels={{ controls: t('graphNavigation'), out: t('zoomOut'),
      into: t('zoomIn'), menu: t('zoomLevel'), value: value => t('zoomValue', { value }) }}
    fit={{ label: t('fitGraph'), selected: fitted, onSelect: fit }}
    onZoom={(value) => { initialFit.current = false; lastFit.current = null; engine.current?.zoom(value, duration()) }}
    onActiveChange={() => {}} />
  </div>
}
