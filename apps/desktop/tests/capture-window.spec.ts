/** 随手记只加载专用编辑页，编辑器就绪前不显示窗口。 */
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { DesktopCaptureWindow } from '../src/capture-window.ts'

const native = vi.hoisted(() => ({ create: vi.fn<() => EventEmitter>() }))
vi.mock('electron', () => ({ BrowserWindow: function () { return native.create() } }))

it('opens the note document without the application bootstrap', async () => {
  const window = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { id: 1, send: vi.fn(), setWindowOpenHandler: vi.fn() }),
    loadURL: vi.fn(async () => {}), isDestroyed: () => false, isMinimized: () => false,
    show: vi.fn(), hide: vi.fn(), focus: vi.fn(), restore: vi.fn(), setTitle: vi.fn(), destroy: vi.fn(),
  })
  native.create.mockReturnValue(window)
  const capture = new DesktopCaptureWindow('/preload.cjs', () => '随手记', () => false)
  const opened = capture.open()
  await Promise.resolve()
  expect(window.loadURL).toHaveBeenCalledWith('dsh-app://app/capture/index.html')
  expect(window.show).not.toHaveBeenCalled()
  capture.ready()
  await opened
  expect(window.show).toHaveBeenCalledOnce()
  await capture.open()
  expect(native.create).toHaveBeenCalledOnce()
  const preventDefault = vi.fn()
  window.emit('close', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(window.hide).toHaveBeenCalledOnce()
})
