import { join, normalize, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, protocol, shell } from "electron"
import type { HiramakeConfig, ConfirmOptions, ThemeSource } from "../preload/api"
import { openInEditor, openInTerminal } from "./externalApps"

const SCHEME = "hiramake"
/** Height of the renderer's title bar row; keep in step with `--titlebar-height` in global.css. */
const TITLEBAR_HEIGHT = 40
const THEME_SOURCES: ReadonlyArray<ThemeSource> = ["system", "light", "dark"]

/** The Windows/Linux window controls, in the values `--color-bg` and `--color-tx-2` have in theme.css. */
const titleBarOverlay = (): Electron.TitleBarOverlayOptions => ({
  ...(nativeTheme.shouldUseDarkColors
    ? { color: "#100f0f", symbolColor: "#878580" }
    : { color: "#fffcf0", symbolColor: "#6f6e69" }),
  height: TITLEBAR_HEIGHT,
})
const serverUrl = process.env.HIRAMAKE_SERVER_URL ?? "http://127.0.0.1:4100"

// In production the renderer is served from hiramake://app/ (a real origin, unlike file://).
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

function createWindow() {
  const win = new BrowserWindow({
    // The size of the first window. From then on Electron keeps its place, size and display mode under its name.
    width: 1200,
    height: 800,
    name: "main",
    windowStatePersistence: true,
    // The renderer draws its own title bar: the sidebar header and the tab bar share the top row.
    titleBarStyle: "hidden",
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarOverlay: titleBarOverlay() }),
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
  // HIRAMAKE_RENDERER_URL is set by the Rsbuild dev plugin; otherwise load the built files.
  void win.loadURL(process.env.HIRAMAKE_RENDERER_URL ?? `${SCHEME}://app/`)
}

app.whenReady().then(() => {
  const rendererDir = join(app.getAppPath(), "dist/renderer")
  protocol.handle(SCHEME, (request) => {
    const { pathname } = new URL(request.url)
    const file = normalize(join(rendererDir, pathname === "/" ? "index.html" : decodeURIComponent(pathname)))
    if (!file.startsWith(rendererDir + sep)) return new Response("Not found", { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })

  const homeDir = app.getPath("home")
  const defaultCwd = process.env.HIRAMAKE_DEFAULT_CWD ?? homeDir
  ipcMain.handle("hiramake:config", (): HiramakeConfig => ({ serverUrl, defaultCwd, homeDir }))
  ipcMain.handle("hiramake:pick-directory", async (event): Promise<string | null> => {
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

  ipcMain.handle("hiramake:confirm", async (event, options: ConfirmOptions): Promise<boolean> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const dialogOptions: Electron.MessageBoxOptions = {
      type: "warning",
      message: String(options.message),
      detail: String(options.detail),
      buttons: [String(options.confirmLabel), "キャンセル"],
      defaultId: 1,
      cancelId: 1,
    }
    const result = win
      ? await dialog.showMessageBox(win, dialogOptions)
      : await dialog.showMessageBox(dialogOptions)
    return result.response === 0
  })

  ipcMain.handle("hiramake:open-in-editor", (_event, targetPath: string) =>
    openInEditor(String(targetPath), { openPath: (p) => shell.openPath(p) })
  )
  ipcMain.handle("hiramake:open-in-terminal", (_event, targetPath: string) => openInTerminal(String(targetPath)))
  ipcMain.handle("hiramake:copy-text", (_event, text: string) => {
    clipboard.writeText(String(text))
  })
  ipcMain.handle("hiramake:set-theme", (_event, theme: ThemeSource) => {
    if (THEME_SOURCES.includes(theme)) nativeTheme.themeSource = theme
  })
  if (process.platform !== "darwin") {
    nativeTheme.on("updated", () => {
      for (const win of BrowserWindow.getAllWindows()) win.setTitleBarOverlay(titleBarOverlay())
    })
  }

  createWindow()
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
