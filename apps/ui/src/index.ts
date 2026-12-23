import "./styles/global.css";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { BrowserHost } from "effect/ui/html";
import { App } from "./components/app/App";
import { LoggedOut } from "./components/app/LoggedOut";
import { loadLayout } from "./services/LayoutStore";
import { loadOpenTabs } from "./services/OpenTabsStore";
import { ServerConnection } from "./services/ServerConnection";
import { followLogins, openSession } from "./services/Session";

const start = Effect.gen(function* () {
  const root = document.getElementById("root")!;
  const session = yield* openSession(HIRAMAKE_SERVER_URL ?? location.origin);
  yield* followLogins;
  if (session === null) return yield* BrowserHost.mount(LoggedOut, {}, root).pipe(Layer.launch);

  const { homeDir } = session;
  return yield* BrowserHost.mount(App, { openTabs: loadOpenTabs(), layout: loadLayout(), homeDir }, root).pipe(
    Layer.provide(Layer.succeed(ServerConnection, session.connection)),
    Layer.provide(FetchHttpClient.layer),
    Layer.launch,
  );
}).pipe(Effect.provide(FetchHttpClient.layer));

Effect.runFork(start);
