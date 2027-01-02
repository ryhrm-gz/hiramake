import "./styles/global.css";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { BrowserHost } from "effect/ui/html";
import { App } from "./components/app/App";
import { LoggedOut } from "./components/app/LoggedOut";
import { tellDrafts } from "./components/app/lib/windowParts";
import { loadLayout } from "./services/LayoutStore";
import { loadOpenTabs } from "./services/OpenTabsStore";
import { ServerConnection } from "./services/ServerConnection";
import { followLogins, openSession } from "./services/Session";

const start = Effect.gen(function* () {
  const root = document.getElementById("root")!;
  // First, as the app may open a new login while this waits for the server.
  yield* followLogins;
  const session = yield* openSession(HIRAMAKE_SERVER_URL ?? location.origin);
  if (session === null) return yield* BrowserHost.mount(LoggedOut, {}, root).pipe(Layer.launch);

  yield* Effect.forkChild(tellDrafts);
  const { homeDir } = session;
  return yield* BrowserHost.mount(App, { openTabs: loadOpenTabs(), layout: loadLayout(), homeDir }, root, {
    query: { idleTimeToLive: "30 seconds" },
  }).pipe(Layer.provide(Layer.succeed(ServerConnection, session.connection)), Layer.launch);
}).pipe(Effect.provide(FetchHttpClient.layer));

Effect.runFork(start);
