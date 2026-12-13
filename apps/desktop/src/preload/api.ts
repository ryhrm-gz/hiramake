/** What the preload script exposes to the renderer as `window.ade`. */
export interface AdeConfig {
  readonly serverUrl: string
  readonly defaultCwd: string
}

export interface ConfirmOptions {
  readonly message: string
  readonly detail: string
  readonly confirmLabel: string
}

export interface ExternalActionResult {
  readonly ok: boolean
  readonly error?: string | undefined
}

export interface AdeBridge {
  getConfig(): Promise<AdeConfig>
  pickDirectory(): Promise<string | null>
  /** A native warning dialog; resolves true when the user picks `confirmLabel`. */
  confirm(options: ConfirmOptions): Promise<boolean>
  openInEditor(path: string): Promise<ExternalActionResult>
  openInTerminal(path: string): Promise<ExternalActionResult>
  copyText(text: string): Promise<void>
}
