/** 专用便签不暴露应用启动、浏览器或配置接口。 @module */
import { contextBridge } from 'electron'
import { createCaptureBridge } from './preload-capture-bridge.ts'
import { syncNativeTheme } from './preload-theme.ts'

if (location.href.startsWith('dsh-app://app/capture/')) {
  contextBridge.exposeInMainWorld('dshCapture', createCaptureBridge(true))
  syncNativeTheme()
}
