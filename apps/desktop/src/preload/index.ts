import { contextBridge, ipcRenderer } from "electron"
import type { AdeBridge } from "./api"

const bridge: AdeBridge = {
  getConfig: () => ipcRenderer.invoke("ade:config"),
}

contextBridge.exposeInMainWorld("ade", bridge)
