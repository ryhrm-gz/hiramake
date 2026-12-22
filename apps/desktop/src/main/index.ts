import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, protocol, shell } from "electron";
import type { HiramakeConfig, ConfirmOptions, ThemeSource } from "../preload/api";
import { openInEditor, openInTerminal } from "./externalApps";
import { runServer } from "./managedServer";
import type { ServerConnection } from "./serverProcess";

const SCHEME = "hiramake";
/** Height of the renderer's title bar row; keep in step with `--titlebar-height` in global.css. */
const TITLEBAR_HEIGHT = 40;
const THEME_SOURCES: ReadonlyArray<ThemeSource> = ["system", "light", "dark"];

/**
 * What the window shows where there is no page: before the first paint, and while it closes, when the page is already
 * gone. Electron's default is white. The values are those of `--color-bg` in theme.css.
 */
const backgroundColor = (): string => (nativeTheme.shouldUseDarkColors ? "#100f0f" : "#fffcf0");

/** The Windows/Linux window controls; the symbols have the values of `--color-tx-2` in theme.css. */
const titleBarOverlay = (): Electron.TitleBarOverlayOptions => ({
  color: backgroundColor(),
  symbolColor: nativeTheme.shouldUseDarkColors ? "#878580" : "#6f6e69",
  height: TITLEBAR_HEIGHT,
});

/**
 * The server `bun run dev` runs next to the app, so that rebuilding the main process, which restarts the app, stops no
 * agents. Without one the app runs its own (`runServer`).
 */
const devServer = ((): ServerConnection | null => {
  const { HIRAMAKE_SERVER_URL: url, HIRAMAKE_TOKEN: token } = process.env;
  // Editors and terminals opened from the app inherit the environment.
  delete process.env.HIRAMAKE_TOKEN;
  if (!url) return null;
  if (!token) throw new Error("HIRAMAKE_TOKEN is not set; `bun run dev` in the repository's root sets it");
  return { url, token };
})();

// In production the renderer is served from hiramake://app/ (a real origin, unlike file://).
// HIRAMAKE_RENDERER_URL is set by the Rsbuild dev plugin; otherwise load the built files.
const rendererUrl = process.env.HIRAMAKE_RENDERER_URL ?? `${SCHEME}://app/`;

/** Whether `url` is a page of the app, which alone may have the preload's API and with it the server's token. */
const isRendererUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, host } = new URL(url);
  const renderer = new URL(rendererUrl);
  return protocol === renderer.protocol && host === renderer.host;
};

const openExternal = (url: string) => {
  if (url.startsWith("https:") || url.startsWith("http:")) void shell.openExternal(url);
};

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function createWindow() {
  const win = new BrowserWindow({
    // The size of the first window. From then on Electron keeps its place, size and display mode under its name.
    width: 1200,
    height: 800,
    name: "main",
    windowStatePersistence: true,
    // Shown once the page is painted. By then it has set its theme too, which may not be the system's.
    show: false,
    backgroundColor: backgroundColor(),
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
  });
  win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => {
    if (isRendererUrl(event.url)) return;
    event.preventDefault();
    openExternal(event.url);
  });
  void win.loadURL(rendererUrl);
}

const showWindow = () => {
  const [win] = BrowserWindow.getAllWindows();
  if (win === undefined) return createWindow();
  if (win.isMinimized()) win.restore();
  win.focus();
};

const start = () => {
  const rendererDir = join(app.getAppPath(), "dist/renderer");
  protocol.handle(SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    const file = normalize(join(rendererDir, pathname === "/" ? "index.html" : decodeURIComponent(pathname)));
    if (!file.startsWith(rendererDir + sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const homeDir = app.getPath("home");
  const defaultCwd = process.env.HIRAMAKE_DEFAULT_CWD ?? homeDir;
  const server =
    devServer ??
    runServer(
      { command: "bun", args: [join(app.getAppPath(), "../server/src/main.ts"), "--managed"] },
      { onStay: showWindow },
    );
  ipcMain.handle("hiramake:config", async (event): Promise<HiramakeConfig> => {
    if (!isRendererUrl(event.senderFrame?.url ?? "")) throw new Error("Not a page of the app");
    const { url, token } = await server;
    return { serverUrl: url, serverToken: token, defaultCwd, homeDir };
  });
  ipcMain.handle("hiramake:pick-directory", async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      defaultPath: defaultCwd,
      properties: ["openDirectory"],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("hiramake:confirm", async (event, options: ConfirmOptions): Promise<boolean> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const dialogOptions: Electron.MessageBoxOptions = {
      type: "warning",
      message: String(options.message),
      detail: String(options.detail),
      buttons: [String(options.confirmLabel), "キャンセル"],
      defaultId: 1,
      cancelId: 1,
    };
    const result = win ? await dialog.showMessageBox(win, dialogOptions) : await dialog.showMessageBox(dialogOptions);
    return result.response === 0;
  });

  ipcMain.handle("hiramake:open-in-editor", (_event, targetPath: string) =>
    openInEditor(String(targetPath), { openPath: (p) => shell.openPath(p) }),
  );
  ipcMain.handle("hiramake:open-in-terminal", (_event, targetPath: string) => openInTerminal(String(targetPath)));
  ipcMain.handle("hiramake:copy-text", (_event, text: string) => {
    clipboard.writeText(String(text));
  });
  ipcMain.handle("hiramake:set-theme", (_event, theme: ThemeSource) => {
    if (THEME_SOURCES.includes(theme)) nativeTheme.themeSource = theme;
  });
  nativeTheme.on("updated", () => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.setBackgroundColor(backgroundColor());
      if (process.platform !== "darwin") win.setTitleBarOverlay(titleBarOverlay());
    }
  });

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
};

// Two servers must not open one database, so a second app only shows the first. One with the dev server has none.
if (devServer !== null || app.requestSingleInstanceLock()) {
  app.on("second-instance", showWindow);
  void app.whenReady().then(start);
} else {
  app.quit();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
