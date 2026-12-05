/** CSS 决定布局；Canvas 使用绘图缓冲、浮层避让区域的数值像素与已解析主题色。 @module */
import type { LabelRect } from './graph-labels.ts'
import type { MemoryEntityType } from '@deepseek-ai/dsh-atlas-memory/types'
/** 绘制使用的已解析主题色。 */
export interface CanvasPalette extends Record<MemoryEntityType, string> {
  ink: string
  background: string
  edge: string
  faintEdge: string
  accent: string
}
/** 绘图缓冲需要的尺寸及主题。 */
export interface CanvasSurface { width: number; height: number; palette: CanvasPalette }

/**
 * Canvas 文字避让已渲染浮层所需的像素区域；不改变 DOM 布局。
 * @param element 画布宿主。
 * @returns 相对于画布的可见浮层矩形。
 */
export function readCanvasObstacles(element: HTMLElement): LabelRect[] {
  const origin = element.getBoundingClientRect()
  const overlays = element.closest('[data-entity-frame]')?.querySelectorAll<HTMLElement>('[data-canvas-obstacle]') ?? []
  return Array.from(overlays).flatMap((overlay) => {
    const rect = overlay.getBoundingClientRect()
    return rect.width === 0 || rect.height === 0 ? [] : [{ x: rect.x - origin.x - 4, y: rect.y - origin.y - 4,
      width: rect.width + 8, height: rect.height + 8 }]
  })
}

/**
 * Canvas API 的绘图缓冲和坐标转换只接受像素，不能由 CSS 百分比替代。
 * @param element CSS 已完成布局的画布宿主。
 * @param publish 将尺寸与主题用于本地渲染器，不写入领域或父级状态。
 * @returns 释放本宿主的观察器与系统主题监听。
 */
export function observeCanvasSurface(element: HTMLElement, publish: (value: CanvasSurface) => void): () => void {
  let disposed = false
  const color = (tone: keyof CanvasPalette): string => getComputedStyle(element.querySelector<HTMLElement>(`[data-canvas-tone="${tone}"]`) as HTMLElement).color
  const update = (): void => {
    if (disposed) return
    publish({ width: element.clientWidth, height: element.clientHeight, palette: {
      person: color('person'), organization: color('organization'), project: color('project'), product: color('product'),
      tool: color('tool'), resource: color('resource'), concept: color('concept'), unclassified: color('unclassified'), ink: color('ink'),
      background: color('background'), edge: color('edge'), faintEdge: color('faintEdge'), accent: color('accent'),
    } })
  }
  const resize = new ResizeObserver(update); resize.observe(element)
  const theme = new MutationObserver(update)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] })
  theme.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-ds-dark-theme'] })
  const media = window.matchMedia('(prefers-color-scheme: dark)'); media.addEventListener('change', update)
  update()
  return () => { disposed = true; resize.disconnect(); theme.disconnect(); media.removeEventListener('change', update) }
}
