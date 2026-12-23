import "./styles/global.css";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { BrowserHost } from "effect/ui/html";
import { App } from "./components/app/App";
import { LoggedOut } from "./components/app/LoggedOut";
import { loadLayout } from "./services/LayoutStore";
import { loadOpenTabs } from "./services/OpenTabsStore";
import { applyTheme, loadPreferences } from "./services/PreferencesStore";
import { ServerConnection } from "./services/ServerConnection";
import { followLogins, openSession } from "./services/Session";

// Before anything is drawn, so the page never shows the other theme first.
const preferences = loadPreferences();
applyTheme(preferences.theme);

const start = Effect.gen(function* () {
  const root = document.getElementById("root")!;
  const session = yield* openSession(HIRAMAKE_SERVER_URL ?? location.origin);
  yield* followLogins(session?.connection.token ?? null);
  if (session === null) return yield* BrowserHost.mount(LoggedOut, {}, root).pipe(Layer.launch);

  return yield* BrowserHost.mount(
    App,
    { preferences, openTabs: loadOpenTabs(), layout: loadLayout(), homeDir: session.homeDir },
    root,
  ).pipe(
    Layer.provide(Layer.succeed(ServerConnection, session.connection)),
    Layer.provide(FetchHttpClient.layer),
    Layer.launch,
  );
}).pipe(Effect.provide(FetchHttpClient.layer));

Effect.runFork(start);
