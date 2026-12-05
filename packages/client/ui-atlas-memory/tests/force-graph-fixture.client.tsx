/** 模拟第三方引擎的公开回调；真实像素、命中与手势由 Web 验收覆盖。 @module */
import { forwardRef, useImperativeHandle, useRef } from 'react'
import type { ForceGraphProps } from 'react-force-graph-2d'
import type { GraphNode, GraphLink } from '../src/client/graph-model.ts'
import type { observeCanvasSurface } from '../src/client/canvas-surface.ts'
import type { CanvasSurface } from '../src/client/canvas-surface.ts'

interface MockCamera {
  centerAt(x?: number, y?: number): { x: number; y: number }
  zoom(value?: number): number
  graph2ScreenCoords(x: number, y: number): { x: number; y: number }
  pauseAnimation(): void
  resumeAnimation(): void
  d3Force(name: string, force: unknown): void
  d3ReheatSimulation(): void
}
type Props = ForceGraphProps<GraphNode, GraphLink>
/** 记录最近一次公开引擎输入，供坐标与拓扑稳定性断言。 */
export const rendered: { props: Props | null } = { props: null }
/** 记录适配器对第三方物理引擎的公开配置。 */
export const physics = { forces: new Map<string, unknown>(), reheats: 0, paused: false }
/** 可延迟真实尺寸首次到达，以检查隐藏或尚未布局的画布。 */
export const surfaceControl = { immediate: true, publish: (_surface: CanvasSurface): void => {} }
/** 为 jsdom 提供固定像素表面，不创建浏览器观察器。 */
export const observe: typeof observeCanvasSurface = (_element, publish) => {
  surfaceControl.publish = publish
  if (surfaceControl.immediate) publish({ width: 800, height: 500, palette: { person: 'blue', organization: 'green', project: 'purple',
    product: 'teal', tool: 'orange', resource: 'coral', concept: 'magenta', unclassified: 'gray',
    ink: 'black', background: 'white', edge: 'gray', faintEdge: 'silver', accent: 'blue' } })
  return () => {}
}
/** 相机替身省略未被测试使用的链式返回与物理引擎；调用者只测试自身适配行为。 */
export const MockForceGraph = forwardRef<MockCamera, Props>(function MockForceGraph(props, ref) {
  rendered.props = props
  const current = useRef(props); current.current = props
  const camera = useRef({ x: 0, y: 0, zoom: 1 })
  useImperativeHandle(ref, () => ({
    pauseAnimation: () => { physics.paused = true }, resumeAnimation: () => { physics.paused = false },
    d3Force: (name, force) => { physics.forces.set(name, force) },
    d3ReheatSimulation: () => { physics.reheats++ },
    centerAt: (x?: number, y?: number) => {
      if (x !== undefined && y !== undefined) { camera.current.x = x; camera.current.y = y }
      return camera.current
    },
    zoom: (value?: number) => {
      if (value !== undefined) { camera.current.zoom = value; current.current.onZoom?.({ k: value, x: 0, y: 0 }) }
      return camera.current.zoom
    },
    graph2ScreenCoords: (x: number, y: number) => ({ x, y }),
  }), [])
  return <div data-testid="engine">{props.graphData?.nodes.filter(node => typeof props.nodeVisibility !== 'function' || props.nodeVisibility(node))
    .map(node => <button type="button" key={node.id} data-testid={`node:${node.id}`}
      onClick={() => { props.onNodeClick?.(node, new MouseEvent('click')) }}>{node.id}</button>)}
  {props.graphData?.links.filter(link => typeof props.linkVisibility !== 'function' || props.linkVisibility(link))
    .map(link => <button type="button" key={link.key} onClick={() => { props.onLinkClick?.(link, new MouseEvent('click')) }}>{link.key}</button>)}
  </div>
})
