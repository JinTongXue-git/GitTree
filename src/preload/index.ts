import { contextBridge } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// 供渲染进程使用的自定义 API
const customApi = {}

// 仅当启用上下文隔离时，才使用 `contextBridge` API 将 Electron API
// 暴露给渲染进程；否则，直接将其挂载到 DOM 的全局对象上。
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('ipcRenderer', electronAPI.ipcRenderer)
    contextBridge.exposeInMainWorld('customApi', customApi)
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error(error.message)
    } else {
      console.error(error + '不明类型error')
    }
  }
} else {
  // @ts-ignore（在 dts 文件中声明）
  window.ipcRenderer = electronAPI.ipcRenderer
  // @ts-ignore（在 dts 文件中声明）
  window.customApi = customApi
}
