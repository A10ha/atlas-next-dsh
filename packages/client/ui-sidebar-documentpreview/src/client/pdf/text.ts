/** PDF.js's viewer owns selection boundaries and copy normalization; the overlay follows its canvas. */
// The official viewer resolves its version-matched engine through pdfjsLib.
import 'pdfjs-dist'
import { TextLayerBuilder } from 'pdfjs-dist/web/pdf_viewer.mjs'
import type { RenderPdfText } from './document.ts'

/**
 * Create a selectable overlay in a component-owned host.
 * @param host - absolute overlay matching the displayed canvas dimensions.
 * @returns 渲染器在排版完成后、Promise 兑现前挂载文字层。取消会移除文字层、断开尺寸监听，并阻止迟到的挂载。
 */
export function pdfTextRenderer(host: HTMLDivElement): RenderPdfText {
  return (page, viewport) => {
    let cancelled = false
    // PDF.js 逐项测量文字，在脱离文档的图层排版可避免反复触发页面样式计算。
    const layer = new TextLayerBuilder({ pdfPage: page, onAppend: () => {
      // 文字排版完成后仍可能收到取消请求。
      if (cancelled) layer.cancel()
      else host.append(container)
    } })
    const container = layer.div
    container.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit))
    container.style.setProperty('--scale-round-x', '1px')
    container.style.setProperty('--scale-round-y', '1px')
    const resize = (): void => {
      // Width fitting must compose with the viewer's page rotation and translation.
      container.style.scale = String(host.getBoundingClientRect().width / viewport.width)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    return {
      // PDF.js 6 declares images as required, but its viewer also renders text-only layers without it.
      promise: layer.render({ viewport } as Parameters<TextLayerBuilder['render']>[0]),
      cancel() {
        cancelled = true
        observer.disconnect()
        // 最后一页卸载时也释放共享的文字选择监听器。
        layer.cancel()
        container.remove()
      },
    }
  }
}
