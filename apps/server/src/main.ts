import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, Layer, Runtime } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { LOGIN_CODE_FRAGMENT } from "@hiramake/protocol";
import { AttachmentStore } from "./store/AttachmentStore";
import { BranchNamingLive } from "./projects/BranchNaming";
import * as Database from "./store/Database";
import { EventStore } from "./store/EventStore";
import { Git } from "./git/Git";
import { GitActionService } from "./git/GitActionService";
import { GitService } from "./git/GitService";
import { HostService } from "./host/HostService";
import { LoginCodes } from "./http/LoginCodes";
import { PrimaryBranchSync } from "./git/PrimaryBranchSync";
import { HttpLive } from "./http/Http";
import { readStart, reportReady } from "./ManagedStart";
import { ProjectService } from "./projects/ProjectService";
import { ProviderService } from "./providers/ProviderService";
import * as RequestGuard from "./http/RequestGuard";
import { AntigravityAdapter } from "./providers/AntigravityAdapter";
import { ClaudeAdapter } from "./providers/ClaudeAdapter";
import { TerminalService } from "./host/TerminalService";
import * as UiFiles from "./http/UiFiles";
import { WorktreeService } from "./projects/WorktreeService";
import { WorktreeSetupService } from "./projects/WorktreeSetupService";

const { values: args } = parseArgs({
  options: {
    /** Run by the menu bar app as its child, which picks the token (`ManagedStart`). */
    managed: { type: "boolean", default: false },
    /** The folder with the built UI. The app names the one in its bundle. */
    ui: { type: "string", default: join(import.meta.dir, "../../ui/dist/app") },
  },
});
// Always the same one: what the UI keeps in `localStorage`, such as its open tabs, is kept by the port.
const port = Number(process.env.HIRAMAKE_PORT ?? 4100);
// This machine only: whoever has the token can run commands on it, and it goes over plain HTTP.
const hostname = process.env.HIRAMAKE_HOST ?? "127.0.0.1";
const stateDir = process.env.HIRAMAKE_HOME ?? join(homedir(), ".hiramake");
// Where new git worktrees go by default (`<root>/<project>/<worktree>`); the app's settings can override it.
const worktreeRoot = process.env.HIRAMAKE_WORKTREE_ROOT ?? join(homedir(), "hiramake");
// The agents the user installed, from the PATH unless told otherwise.
const claudeBin = process.env.HIRAMAKE_CLAUDE_BIN ?? "claude";
const agyBin = process.env.HIRAMAKE_AGY_BIN ?? "agy";
// Where the UI is when the server does not serve it: in development, the Rsbuild dev server.
const uiUrl = process.env.HIRAMAKE_UI_URL;
mkdirSync(stateDir, { recursive: true });

const ServicesLive = Layer.mergeAll(BranchNamingLive, GitActionService.layer, PrimaryBranchSync.schedule).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ProjectService.layer,
      WorktreeService.layer({ defaultRoot: worktreeRoot }),
      GitService.layer,
      PrimaryBranchSync.layer,
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(TerminalService.layer, WorktreeSetupService.layer, HostService.layer)),
  Layer.provideMerge(ProviderService.layer),
  Layer.provideMerge(Git.layer),
  Layer.provideMerge(ClaudeAdapter.layer({ command: claudeBin })),
  Layer.provideMerge(AntigravityAdapter.layer({ command: agyBin })),
  Layer.provideMerge(EventStore.layer),
  Layer.provideMerge(AttachmentStore.layer(join(stateDir, "attachments"))),
  Layer.provide(Database.layer(join(stateDir, "state.sqlite")).pipe(Layer.orDie)),
  Layer.provide(BunServices.layer),
);

const UiLive = uiUrl === undefined ? UiFiles.layer(args.ui) : Layer.empty;

const serverLayer = (token: string) =>
  HttpRouter.serve(
    Layer.mergeAll(
      HttpLive,
      UiLive,
      RequestGuard.layer({ token, uiOrigin: uiUrl === undefined ? undefined : new URL(uiUrl).origin, hostname }),
    ),
    // The app shows the end of the output when the server fails, which each request's line would push out.
    { disableLogger: args.managed },
  ).pipe(
    Layer.tap(() =>
      Effect.gen(function* () {
        const terminals = yield* TerminalService;
        yield* Effect.addFinalizer(() => terminals.closeAllSockets);
      }),
    ),
    Layer.provide(ServicesLive),
  );

/**
 * The token `bun run dev` keeps the same while the server restarts with each change, so that a page stays logged in;
 * otherwise a new one. It is taken out of what child processes inherit.
 */
const ownToken = Effect.sync(() => {
  const token = process.env.HIRAMAKE_TOKEN;
  delete process.env.HIRAMAKE_TOKEN;
  return token || Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
});

/** Tells whoever started the server by hand how to open the UI, as there is no app to do it. */
const printLoginUrl = Effect.fnUntraced(function* (url: string) {
  if (uiUrl === undefined && !existsSync(args.ui)) {
    return yield* Console.log(`The UI is not built (${args.ui}); run \`bun run build:ui\` in the repository's root`);
  }
  const code = yield* (yield* LoginCodes).create("1 hour");
  yield* Console.log(`Open hiramake, once and within an hour: ${new URL(LOGIN_CODE_FRAGMENT + code, uiUrl ?? url)}`);
});

const program = Effect.gen(function* () {
  const { token, closed } = args.managed ? yield* readStart : { token: yield* ownToken, closed: Effect.never };
  yield* serverLayer(token).pipe(
    Layer.tap(() => HttpServer.addressFormattedWith((url) => (args.managed ? reportReady(url, uiUrl ?? url) : printLoginUrl(url)))),
    Layer.provide(LoginCodes.layer(token)),
    // Not the default 20 seconds for open requests: the UI's `/events` never ends by itself, and the threads are only
    // stopped after the wait.
    Layer.provide(BunHttpServer.layer({ port, hostname, gracefulShutdownTimeout: "1 second" })),
    Layer.launch,
    Effect.raceFirst(closed),
  );
});

// runMain handles SIGINT/SIGTERM: layers close in reverse, threads get ThreadStopped. So they do when a managed
// server's stdin closes. By default a program that just ends does not call `process.exit`, and `bun --watch` then stays,
// waiting for the next change.
BunRuntime.runMain(program, { teardown: (exit) => Runtime.defaultTeardown(exit, (code) => process.exit(code)) });
