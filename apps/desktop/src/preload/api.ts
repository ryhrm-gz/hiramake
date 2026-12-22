/** What the preload script exposes to the renderer as `window.hiramake`. */
export interface HiramakeConfig {
  readonly serverUrl: string;
  /** What every request to the server has to carry. It never goes into a URL: sign the path with it (`signPath`). */
  readonly serverToken: string;
  readonly defaultCwd: string;
  /** The user's home folder, or null where it isn't known, as in a browser. */
  readonly homeDir: string | null;
}

export interface ConfirmOptions {
  readonly message: string;
  readonly detail: string;
  readonly confirmLabel: string;
}

export interface ExternalActionResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
}

/** Electron's `nativeTheme.themeSource`. */
export type ThemeSource = "system" | "light" | "dark";

export interface HiramakeBridge {
  /** `process.platform` of the app, so the renderer can leave room for the window controls. */
  readonly platform: string;
  getConfig(): Promise<HiramakeConfig>;
  pickDirectory(): Promise<string | null>;
  /** A native warning dialog; resolves true when the user picks `confirmLabel`. */
  confirm(options: ConfirmOptions): Promise<boolean>;
  openInEditor(path: string): Promise<ExternalActionResult>;
  openInTerminal(path: string): Promise<ExternalActionResult>;
  copyText(text: string): Promise<void>;
  /** Draws the window's native parts (title bar, dialogs) in `theme`. */
  setTheme(theme: ThemeSource): Promise<void>;
}
