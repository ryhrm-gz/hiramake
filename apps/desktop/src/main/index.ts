import { join, normalize, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { app, BrowserWindow, clipboard, dialog, ipcMain, net, protocol, shell } from "electron"
import type { AdeConfig, ConfirmOptions } from "../preload/api"
import { openInEditor, openInTerminal } from "./externalApps"

const SCHEME = "ryhrm-gz-ade"
/** Height of the renderer's title bar row; keep in step with `--app-titlebar-height` in App.css; the overlay colors
 * match `--color-bg-sidebar` and `--color-text-secondary` in tokens.css. */
const TITLEBAR_HEIGHT = 40
const serverUrl = process.env.ADE_SERVER_URL ?? "http://127.0.0.1:4100"

// In production the renderer is served from ryhrm-gz-ade://app/ (a real origin, unlike file://).
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    // The renderer draws its own title bar: the sidebar header and the tab bar share the top row.
    titleBarStyle: "hidden",
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarOverlay: { color: "#151820", symbolColor: "#a1abbf", height: TITLEBAR_HEIGHT } }),
    webPreferences: {
      preload: join(app.getAppPath(), "dist/preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:") || url.startsWith("http:")) {
      void shell.openExternal(url)
    }
    return { action: "deny" }
  })
  // ADE_RENDERER_URL is set by the Rsbuild dev plugin; otherwise load the built files.
  void win.loadURL(process.env.ADE_RENDERER_URL ?? `${SCHEME}://app/`)
}

app.whenReady().then(() => {
  const rendererDir = join(app.getAppPath(), "dist/renderer")
  protocol.handle(SCHEME, (request) => {
    const { pathname } = new URL(request.url)
    const file = normalize(join(rendererDir, pathname === "/" ? "index.html" : decodeURIComponent(pathname)))
    if (!file.startsWith(rendererDir + sep)) return new Response("Not found", { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })

  const defaultCwd = process.env.ADE_DEFAULT_CWD ?? app.getPath("home")
  ipcMain.handle("ade:config", (): AdeConfig => ({ serverUrl, defaultCwd }))
  ipcMain.handle("ade:pick-directory", async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      defaultPath: defaultCwd,
      properties: ["openDirectory"],
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle("ade:confirm", async (event, options: ConfirmOptions): Promise<boolean> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const dialogOptions: Electron.MessageBoxOptions = {
      type: "warning",
      message: String(options.message),
      detail: String(options.detail),
      buttons: [String(options.confirmLabel), "Cancel"],
      defaultId: 1,
      cancelId: 1,
    }
    const result = win
      ? await dialog.showMessageBox(win, dialogOptions)
      : await dialog.showMessageBox(dialogOptions)
    return result.response === 0
  })

  ipcMain.handle("ade:open-in-editor", (_event, targetPath: string) =>
    openInEditor(String(targetPath), { openPath: (p) => shell.openPath(p) })
  )
  ipcMain.handle("ade:open-in-terminal", (_event, targetPath: string) => openInTerminal(String(targetPath)))
  ipcMain.handle("ade:copy-text", (_event, text: string) => {
    clipboard.writeText(String(text))
  })

  createWindow()
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
