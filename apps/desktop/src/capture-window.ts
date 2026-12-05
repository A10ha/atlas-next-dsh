/** 独立的随手记窗口，关闭时隐藏以保留编辑器和自动保存。 @module */
import { BrowserWindow, type WebContents } from 'electron'
import type { DesktopCaptureResult, NoteId } from '@deepseek-ai/dsh-client-ui-atlas-workbench/types'
import { DESKTOP_IPC } from './ipc.ts'

/** 单个应用实例拥有的随手记窗口。 */
export class DesktopCaptureWindow {
  private current: BrowserWindow | undefined
  private loaded: Promise<void> | undefined
  private noteId: NoteId | undefined
  private prepared: Promise<void> | undefined
  private confirmReady: (() => void) | undefined
  private provider: WebContents | undefined
  private releaseProvider: (() => void) | undefined
  private sequence = 0
  private readonly pending = new Map<number, { resolve(value: DesktopCaptureResult): void; reject(error: Error): void }>()

  /** @param preload 受信任的应用预加载脚本。 @param title 本地化窗口标题。 @param quitting 应用退出状态。 */
  constructor(private readonly preload: string, private readonly title: () => string, private readonly quitting: () => boolean) {}

  /** 判断请求是否来自当前随手记页面。 @param contents 请求发起方。 @returns 是否为拥有的窗口。 */
  owns(contents: WebContents | number | undefined): boolean {
    return contents !== undefined && this.current !== undefined && !this.current.isDestroyed()
      && (typeof contents === 'number' ? this.current.webContents.id === contents : this.current.webContents === contents)
  }

  /** 预热独立编辑页。 @param provider 已加载的主窗口。 @returns 本地编辑页加载完成。 */
  async warm(provider?: WebContents): Promise<void> {
    if (provider !== undefined && provider !== this.provider) {
      this.releaseProvider?.()
      this.provider = provider
      const destroyed = () => { if (this.provider === provider) this.disconnect() }
      provider.once('destroyed', destroyed)
      this.releaseProvider = () => { provider.off('destroyed', destroyed) }
    }
    if (this.current === undefined || this.current.isDestroyed()) {
      const window = new BrowserWindow({ width: 520, height: 620, minWidth: 390, minHeight: 360,
        title: this.title(), show: false, autoHideMenuBar: true,
        webPreferences: { preload: this.preload, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
      })
      this.current = window
      this.prepared = new Promise((resolve) => { this.confirmReady = resolve })
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key.toLowerCase() === 'w'
          && (process.platform === 'darwin' ? input.meta : input.control)) {
          event.preventDefault()
          window.hide()
        }
      })
      window.webContents.on('page-title-updated', (event) => { event.preventDefault(); window.setTitle(this.title()) })
      window.on('close', (event) => { if (!this.quitting()) { event.preventDefault(); window.hide() } })
      window.on('closed', () => { if (this.current === window) { this.current = undefined; this.loaded = undefined } })
      this.loaded = window.loadURL('dsh-app://app/capture/index.html').catch((error: unknown) => {
        window.destroy()
        throw error
      })
    }
    await this.loaded
  }

  /** 唤起已预热的便签，只在编辑器挂载后显示。 @param noteId 素材标识。 @returns 窗口显示完成。 */
  async open(noteId?: NoteId): Promise<void> {
    this.noteId = noteId
    await this.warm()
    await this.prepared
    const window = this.current
    if (window === undefined || window.isDestroyed() || this.quitting()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    window.webContents.send(DESKTOP_IPC.captureOpened, noteId)
  }

  /** 交付首次打开请求，之后改用窗口事件。 @returns 要编辑的素材。 */
  ready(): NoteId | undefined { this.confirmReady?.(); return this.noteId }

  /** 最小化窗口，不卸载编辑器。 */
  minimize(): void { this.current?.minimize() }

  /** 转发固定素材操作；正文校验仍由原 Remote 负责。 @param request 私有请求。 @returns 素材操作结果。 */
  request(request: unknown): Promise<DesktopCaptureResult> {
    if (request === null || typeof request !== 'object' || !('kind' in request)
      || !['boot', 'read', 'write', 'upload', 'preview', 'remember'].includes(String(request.kind))) return Promise.reject(new Error('Invalid capture request'))
    const provider = this.provider
    if (provider === undefined || provider.isDestroyed()) return Promise.reject(new Error('Capture provider unavailable'))
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      provider.send(DESKTOP_IPC.captureRequest, id, request)
    })
  }

  /** 接收主页面的固定请求回执。 @param id 请求序号。 @param response 回执。 */
  respond(id: unknown, response: unknown): void {
    if (typeof id !== 'number' || response === null || typeof response !== 'object' || !('ok' in response)) throw new Error('Invalid capture response')
    const task = this.pending.get(id)
    if (task === undefined) return
    this.pending.delete(id)
    if (response.ok === true && 'value' in response && typeof response.value === 'object' && response.value !== null) task.resolve(response.value)
    else task.reject(new Error('Capture operation failed'))
  }

  /** 主页面卸载后拒绝在途请求，保留便签草稿。 */
  disconnect(): void {
    this.releaseProvider?.()
    this.releaseProvider = undefined
    this.provider = undefined
    for (const task of this.pending.values()) task.reject(new Error('Capture provider disconnected'))
    this.pending.clear()
  }
}
