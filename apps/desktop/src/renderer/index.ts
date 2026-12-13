import "./global.css"
import "./tokens.css"
import "./shared.css"
import "@xterm/xterm/css/xterm.css"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { BrowserHost } from "effect/ui/html"
import { App } from "./App"
import { DesktopBridge } from "./DesktopBridge"

const start = Effect.gen(function*() {
  const config = typeof window !== "undefined" && window.ade
    ? yield* Effect.promise(() => window.ade.getConfig())
    : { serverUrl: "http://127.0.0.1:4100", defaultCwd: "/" }

  const PlatformLive = Layer.mergeAll(
    FetchHttpClient.layer,
    DesktopBridge.layer(config),
  )

  yield* BrowserHost.mount(
    App,
    {},
    document.getElementById("root")!,
  ).pipe(Layer.provide(PlatformLive), Layer.launch)
})

Effect.runFork(start)
