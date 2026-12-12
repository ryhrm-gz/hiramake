import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { BrowserHost } from "effect/ui/html"
import { App } from "./App"

// The entry provides only platform Layers; App provides its own domain Layers.
BrowserHost.mount(App, {}, document.getElementById("root")!).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.launch,
  Effect.runFork,
)
