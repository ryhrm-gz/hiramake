import { contextBridge, ipcRenderer } from "electron"
import type { AdeBridge } from "./api"

const bridge: AdeBridge = {
  getConfig: () => ipcRenderer.invoke("ade:config"),
  pickDirectory: () => ipcRenderer.invoke("ade:pick-directory"),
  confirm: (options) => ipcRenderer.invoke("ade:confirm", options),
}

contextBridge.exposeInMainWorld("ade", bridge)
