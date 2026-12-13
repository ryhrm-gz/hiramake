import "./styles/global.css"
import "./styles/tokens.css"
import "./styles/vendor.css"
import "./styles/shared.css"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { BrowserHost } from "effect/ui/html"
import { App } from "./components/app/App"
import { DesktopBridge } from "./services/DesktopBridge"

const start = Effect.gen(function*() {
  if (typeof window !== "undefined" && window.ade) {
    document.documentElement.dataset.platform = window.ade.platform
  }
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
