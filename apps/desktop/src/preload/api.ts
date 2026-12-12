/** What the preload script exposes to the renderer as `window.ade`. */
export interface AdeConfig {
  readonly serverUrl: string
}

export interface AdeBridge {
  getConfig(): Promise<AdeConfig>
}
