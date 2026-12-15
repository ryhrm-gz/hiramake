import { contextBridge, ipcRenderer } from "electron"
import type { AdeBridge } from "./api"

const bridge: AdeBridge = {
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke("ade:config"),
  pickDirectory: () => ipcRenderer.invoke("ade:pick-directory"),
  confirm: (options) => ipcRenderer.invoke("ade:confirm", options),
  openInEditor: (path) => ipcRenderer.invoke("ade:open-in-editor", path),
  openInTerminal: (path) => ipcRenderer.invoke("ade:open-in-terminal", path),
  copyText: (text) => ipcRenderer.invoke("ade:copy-text", text),
  setTheme: (theme) => ipcRenderer.invoke("ade:set-theme", theme),
}

contextBridge.exposeInMainWorld("ade", bridge)
