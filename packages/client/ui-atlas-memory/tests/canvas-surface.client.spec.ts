// @vitest-environment jsdom
/** 卸载后迟到的尺寸与主题回调不能更新已释放画布。 @module */
import { afterEach, expect, it, vi } from 'vitest'
import { observeCanvasSurface, readCanvasObstacles, type CanvasSurface } from '../src/client/canvas-surface.ts'

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals() })
it('publishes CSS pixel dimensions and colors, then disconnects every owned observer', () => {
  let resized = (): void => {}; let themed = (): void => {}
  const resizeDisconnect = vi.fn(); const themeDisconnect = vi.fn(); const mediaRemove = vi.fn()
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback } observe() {} disconnect = resizeDisconnect })
  vi.stubGlobal('MutationObserver', class { constructor(callback: () => void) { themed = callback } observe() {} disconnect = themeDisconnect })
  vi.stubGlobal('matchMedia', () => ({ addEventListener: vi.fn(), removeEventListener: mediaRemove }))
  const host = document.createElement('div'); document.body.append(host)
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 500 } })
  for (const tone of ['person', 'organization', 'project', 'product', 'tool', 'resource', 'concept', 'unclassified',
    'ink', 'background', 'edge', 'faintEdge', 'accent']) {
    const swatch = document.createElement('i'); swatch.dataset.canvasTone = tone; swatch.style.color = 'rgb(30, 40, 50)'; host.append(swatch)
  }
  const publish = vi.fn()
  const dispose = observeCanvasSurface(host, publish)
  expect(publish).toHaveBeenCalledWith({ width: 800, height: 500, palette: {
    person: 'rgb(30, 40, 50)', organization: 'rgb(30, 40, 50)', project: 'rgb(30, 40, 50)', product: 'rgb(30, 40, 50)',
    tool: 'rgb(30, 40, 50)', resource: 'rgb(30, 40, 50)', concept: 'rgb(30, 40, 50)', unclassified: 'rgb(30, 40, 50)',
    ink: 'rgb(30, 40, 50)',
    background: 'rgb(30, 40, 50)', edge: 'rgb(30, 40, 50)', faintEdge: 'rgb(30, 40, 50)', accent: 'rgb(30, 40, 50)',
  } })
  resized(); themed(); expect(publish).toHaveBeenCalledTimes(3)
  dispose(); resized(); themed()
  expect(publish).toHaveBeenCalledTimes(3)
  expect(resizeDisconnect).toHaveBeenCalledOnce(); expect(themeDisconnect).toHaveBeenCalledOnce()
  expect(mediaRemove).toHaveBeenCalledWith('change', expect.any(Function))
})

it('translates only visible overlay rectangles into canvas coordinates and tolerates a detached canvas', () => {
  const frame = document.createElement('section'); frame.dataset.entityFrame = ''
  const canvas = document.createElement('div'); frame.append(canvas); document.body.append(frame)
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 800, 500))
  const visible = document.createElement('div'); visible.dataset.canvasObstacle = ''; frame.append(visible)
  vi.spyOn(visible, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 80, 60, 40))
  const zeroWidth = document.createElement('div'); zeroWidth.dataset.canvasObstacle = ''; frame.append(zeroWidth)
  vi.spyOn(zeroWidth, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 10))
  const zeroHeight = document.createElement('div'); zeroHeight.dataset.canvasObstacle = ''; frame.append(zeroHeight)
  vi.spyOn(zeroHeight, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 10, 0))
  expect(readCanvasObstacles(canvas)).toEqual([{ x: 16, y: 26, width: 68, height: 48 }])
  frame.removeChild(canvas)
  expect(readCanvasObstacles(canvas)).toEqual([])
})

it('refreshes node colors when the active theme changes on the body', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const host = document.createElement('div'); document.body.append(host)
  const tones = ['person', 'organization', 'project', 'product', 'tool', 'resource', 'concept', 'unclassified',
    'ink', 'background', 'edge', 'faintEdge', 'accent']
  for (const tone of tones) {
    const swatch = document.createElement('i'); swatch.dataset.canvasTone = tone; swatch.style.color = 'rgb(30, 40, 50)'; host.append(swatch)
  }
  const publish = vi.fn<(value: CanvasSurface) => void>()
  const dispose = observeCanvasSurface(host, publish)
  try {
    const person = host.querySelector<HTMLElement>('[data-canvas-tone="person"]')!
    person.style.color = 'rgb(60, 70, 80)'
    document.body.setAttribute('data-ds-dark-theme', '')
    await vi.waitFor(() => { expect(publish.mock.lastCall?.[0].palette.person).toBe('rgb(60, 70, 80)') })
  } finally { dispose(); document.body.removeAttribute('data-ds-dark-theme') }
})
