/** What the preload script exposes to the renderer as `window.ade`. */
export interface AdeConfig {
  readonly serverUrl: string
  readonly defaultCwd: string
}

export interface AdeBridge {
  getConfig(): Promise<AdeConfig>
  pickDirectory(): Promise<string | null>
}
