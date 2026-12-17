import "./styles/global.css"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { BrowserHost } from "effect/ui/html"
import { App } from "./components/app/App"
import { DesktopBridge } from "./services/DesktopBridge"
import { loadLayout } from "./services/LayoutStore"
import { loadOpenTabs } from "./services/OpenTabsStore"
import { applyTheme, loadPreferences } from "./services/PreferencesStore"

// Before anything is drawn, so the window never shows the other theme first.
const preferences = loadPreferences()
applyTheme(preferences.theme)

const start = Effect.gen(function*() {
  if (typeof window !== "undefined" && window.hiramake) {
    document.documentElement.dataset.platform = window.hiramake.platform
    yield* Effect.promise(() => window.hiramake.setTheme(preferences.theme))
  }
  const config = typeof window !== "undefined" && window.hiramake
    ? yield* Effect.promise(() => window.hiramake.getConfig())
    : { serverUrl: "http://127.0.0.1:4100", defaultCwd: "/", homeDir: null }

  const PlatformLive = Layer.mergeAll(
    FetchHttpClient.layer,
    DesktopBridge.layer(config),
  )

  yield* BrowserHost.mount(
    App,
    { preferences, openTabs: loadOpenTabs(), layout: loadLayout(), homeDir: config.homeDir },
    document.getElementById("root")!,
  ).pipe(Layer.provide(PlatformLive), Layer.launch)
})

Effect.runFork(start)
