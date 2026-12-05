/** 主页面与专用便签页面共用的受限窗口通道。 @module */
import { ipcRenderer } from 'electron'
import { DESKTOP_IPC } from './ipc.ts'
import type { DesktopCaptureApi, DesktopCaptureRequest, DesktopCaptureResult, NoteId } from '@deepseek-ai/dsh-client-ui-atlas-workbench/types'

/** @param isWindow 是否为专用编辑页。 @returns 只包含随手记操作的通道。 */
export function createCaptureBridge(isWindow: boolean): DesktopCaptureApi {
  return {
    isWindow,
    open: id => ipcRenderer.invoke(DESKTOP_IPC.captureOpen, id) as Promise<void>,
    ready: () => ipcRenderer.invoke(DESKTOP_IPC.captureReady) as Promise<NoteId | undefined>,
    minimize: () => ipcRenderer.invoke(DESKTOP_IPC.captureMinimize) as Promise<void>,
    onOpen: (listener) => {
      const handle = (_event: Electron.IpcRendererEvent, id?: NoteId): void => { listener(id) }
      ipcRenderer.on(DESKTOP_IPC.captureOpened, handle)
      return () => { ipcRenderer.off(DESKTOP_IPC.captureOpened, handle) }
    },
    request: request => ipcRenderer.invoke(DESKTOP_IPC.captureRequest, request) as Promise<DesktopCaptureResult>,
    onRequest: (listener) => {
      const handle = (_event: Electron.IpcRendererEvent, id: number, request: DesktopCaptureRequest): void => {
        void Promise.resolve().then(() => listener(request)).then(
          value => ipcRenderer.invoke(DESKTOP_IPC.captureResponse, id, { ok: true, value }),
          () => ipcRenderer.invoke(DESKTOP_IPC.captureResponse, id, { ok: false }),
        ).catch((_error: unknown) => { /* 主进程退出时拒绝余下请求。 */ })
      }
      ipcRenderer.on(DESKTOP_IPC.captureRequest, handle)
      void ipcRenderer.invoke(DESKTOP_IPC.captureWarm).catch((_error: unknown) => { /* 打开窗口时向用户报告预热失败。 */ })
      return () => {
        ipcRenderer.off(DESKTOP_IPC.captureRequest, handle)
        void ipcRenderer.invoke(DESKTOP_IPC.captureDisconnect).catch((_error: unknown) => { /* 主进程退出时清理连接。 */ })
      }
    },
  }
}
