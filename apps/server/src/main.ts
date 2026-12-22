import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { AttachmentStore } from "./AttachmentStore";
import { BranchNamingLive } from "./BranchNaming";
import * as Database from "./Database";
import { EventStore } from "./EventStore";
import { Git } from "./Git";
import { GitActionService } from "./GitActionService";
import { GitService } from "./GitService";
import { PrimaryBranchSync } from "./PrimaryBranchSync";
import { HttpLive } from "./Http";
import { readStart, reportReady } from "./ManagedStart";
import { ProjectService } from "./ProjectService";
import { ProviderService } from "./ProviderService";
import * as RequestGuard from "./RequestGuard";
import { AntigravityAdapter } from "./providers/AntigravityAdapter";
import { ClaudeAdapter } from "./providers/ClaudeAdapter";
import { TerminalService } from "./TerminalService";
import { WorktreeService } from "./WorktreeService";
import { WorktreeSetupService } from "./WorktreeSetupService";

/** Run by the desktop app as its child, which picks the token and takes whatever port is free. */
const managed = process.argv.includes("--managed");
const port = Number(process.env.HIRAMAKE_PORT ?? (managed ? 0 : 4100));
// This machine only: whoever has the token can run commands on it, and it goes over plain HTTP.
const hostname = process.env.HIRAMAKE_HOST ?? "127.0.0.1";
const stateDir = process.env.HIRAMAKE_HOME ?? join(homedir(), ".hiramake");
// Where new git worktrees go by default (`<root>/<project>/<worktree>`); the app's settings can override it.
const worktreeRoot = process.env.HIRAMAKE_WORKTREE_ROOT ?? join(homedir(), "hiramake");
// The agents the user installed, from the PATH unless told otherwise.
const claudeBin = process.env.HIRAMAKE_CLAUDE_BIN ?? "claude";
const agyBin = process.env.HIRAMAKE_AGY_BIN ?? "agy";
// The pages that may call the API: the packaged app, or in development the Rsbuild dev server.
const allowedOrigins = (process.env.HIRAMAKE_ALLOWED_ORIGINS ?? "hiramake://app").split(",");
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
  Layer.provideMerge(Layer.mergeAll(TerminalService.layer, WorktreeSetupService.layer)),
  Layer.provideMerge(ProviderService.layer),
  Layer.provideMerge(Git.layer),
  Layer.provideMerge(ClaudeAdapter.layer({ command: claudeBin })),
  Layer.provideMerge(AntigravityAdapter.layer({ command: agyBin })),
  Layer.provideMerge(EventStore.layer),
  Layer.provideMerge(AttachmentStore.layer(join(stateDir, "attachments"))),
  Layer.provide(Database.layer(join(stateDir, "state.sqlite")).pipe(Layer.orDie)),
  Layer.provide(BunServices.layer),
);

const serverLayer = (token: string) =>
  HttpRouter.serve(Layer.mergeAll(HttpLive, RequestGuard.layer({ token, allowedOrigins, hostname }))).pipe(
    Layer.tap(() =>
      Effect.gen(function* () {
        const terminals = yield* TerminalService;
        yield* Effect.addFinalizer(() => terminals.closeAllSockets);
      }),
    ),
    Layer.provide(ServicesLive),
  );

class MissingToken extends Schema.TaggedError<MissingToken>()("MissingToken", { message: Schema.String }) {}

/** The token `bun run dev` shares between the server and the app, taken out of what child processes inherit. */
const tokenFromEnv = Effect.suspend(() => {
  const token = process.env.HIRAMAKE_TOKEN;
  delete process.env.HIRAMAKE_TOKEN;
  return token
    ? Effect.succeed(token)
    : Effect.fail(
        new MissingToken({ message: "HIRAMAKE_TOKEN is not set; `bun run dev` in the repository's root sets it" }),
      );
});

const program = Effect.gen(function* () {
  const { token, closed } = managed ? yield* readStart : { token: yield* tokenFromEnv, closed: Effect.never };
  yield* serverLayer(token).pipe(
    Layer.tap(() => (managed ? HttpServer.addressFormattedWith(reportReady) : Effect.void)),
    // Not the default 20 seconds for open requests: the app's `/events` never ends by itself, and the threads are only
    // stopped after the wait.
    Layer.provide(BunHttpServer.layer({ port, hostname, gracefulShutdownTimeout: "1 second" })),
    Layer.launch,
    Effect.raceFirst(closed),
  );
});

// runMain handles SIGINT/SIGTERM: layers close in reverse, threads get ThreadStopped. So they do when a managed
// server's stdin closes.
BunRuntime.runMain(program);
