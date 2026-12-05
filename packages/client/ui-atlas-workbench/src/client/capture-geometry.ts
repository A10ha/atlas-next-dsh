/** 将便签完整限制在可交互视口内。 @module */
import type { CaptureGeometry } from './capture-store.ts'
/**
 * 约束拖动、缩放和视口变化，保证标题与关闭操作始终可达。
 * @param value 当前矩形；为空时从右下角打开。
 * @param width 视口宽度。
 * @param height 视口高度。
 * @param top 原生窗口标题栏占用高度。
 * @returns 可见矩形。
 */
export function captureGeometry(value: CaptureGeometry | null, width: number, height: number, top: number): CaptureGeometry {
  const margin = 12
  const left = Math.min(margin, width / 2)
  const minTop = Math.min(Math.max(margin, top), Math.max(0, height - margin - 40))
  const availableWidth = Math.max(1, width - left * 2)
  const availableHeight = Math.max(40, height - minTop - margin)
  const w = Math.min(Math.max(value?.width ?? 560, Math.min(320, availableWidth)), availableWidth)
  const h = Math.min(Math.max(value?.height ?? 500, Math.min(280, availableHeight)), availableHeight)
  return { width: w, height: h, x: Math.min(Math.max(value?.x ?? width - w - margin, left), width - w - left),
    y: Math.min(Math.max(value?.y ?? height - h - margin, minTop), height - h - margin) }
}
