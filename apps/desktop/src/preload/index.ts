import { contextBridge, ipcRenderer } from "electron";
import type { HiramakeBridge } from "./api";

const bridge: HiramakeBridge = {
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke("hiramake:config"),
  pickDirectory: () => ipcRenderer.invoke("hiramake:pick-directory"),
  confirm: (options) => ipcRenderer.invoke("hiramake:confirm", options),
  openInEditor: (path) => ipcRenderer.invoke("hiramake:open-in-editor", path),
  openInTerminal: (path) => ipcRenderer.invoke("hiramake:open-in-terminal", path),
  copyText: (text) => ipcRenderer.invoke("hiramake:copy-text", text),
  setTheme: (theme) => ipcRenderer.invoke("hiramake:set-theme", theme),
};

contextBridge.exposeInMainWorld("hiramake", bridge);
