import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { AttachmentStore } from "./AttachmentStore"
import { BranchNamingLive } from "./BranchNaming"
import * as Database from "./Database"
import { EventStore } from "./EventStore"
import { Git } from "./Git"
import { GitActionService } from "./GitActionService"
import { GitService } from "./GitService"
import { PrimaryBranchSync } from "./PrimaryBranchSync"
import { AllowedWsOrigins, HttpLive } from "./Http"
import { ProjectService } from "./ProjectService"
import { ProviderService } from "./ProviderService"
import { AntigravityAdapter } from "./providers/AntigravityAdapter"
import { ClaudeAdapter } from "./providers/ClaudeAdapter"
import { TerminalService } from "./TerminalService"
import { WorktreeService } from "./WorktreeService"

const port = Number(process.env.HIRAMAKE_PORT ?? 4100)
// Localhost only: there is no auth yet, and a thread can run commands on this machine.
const hostname = process.env.HIRAMAKE_HOST ?? "127.0.0.1"
const stateDir = process.env.HIRAMAKE_HOME ?? join(homedir(), ".hiramake")
// Where new git worktrees go by default (`<root>/<project>/<worktree>`); the app's settings can override it.
const worktreeRoot = process.env.HIRAMAKE_WORKTREE_ROOT ?? join(homedir(), "hiramake")
const agyBin = process.env.HIRAMAKE_AGY_BIN ?? "agy"
// Origins allowed to call the API from a browser context: the Rsbuild dev server and the packaged app.
const allowedOrigins = (process.env.HIRAMAKE_ALLOWED_ORIGINS ?? "http://localhost:3000,hiramake://app").split(",")
mkdirSync(stateDir, { recursive: true })

const ServicesLive = Layer.mergeAll(BranchNamingLive, GitActionService.layer, PrimaryBranchSync.schedule).pipe(
  Layer.provideMerge(Layer.mergeAll(
    ProjectService.layer,
    WorktreeService.layer({ defaultRoot: worktreeRoot }),
    GitService.layer,
    PrimaryBranchSync.layer,
  )),
  Layer.provideMerge(TerminalService.layer),
  Layer.provideMerge(ProviderService.layer),
  Layer.provideMerge(Git.layer),
  Layer.provideMerge(ClaudeAdapter.layer),
  Layer.provideMerge(AntigravityAdapter.layer({ command: agyBin })),
  Layer.provideMerge(EventStore.layer),
  Layer.provideMerge(AttachmentStore.layer(join(stateDir, "attachments"))),
  Layer.provide(Database.layer(join(stateDir, "state.sqlite")).pipe(Layer.orDie)),
  Layer.provide(BunServices.layer),
)

const ServerLive = HttpRouter.serve(Layer.mergeAll(HttpLive, HttpRouter.cors({ allowedOrigins }))).pipe(
  Layer.tap(() =>
    Effect.gen(function*() {
      const terminals = yield* TerminalService
      yield* Effect.addFinalizer(() => terminals.closeAllSockets)
    })
  ),
  Layer.provide(Layer.succeed(AllowedWsOrigins, allowedOrigins)),
  Layer.provide(ServicesLive),
  Layer.provide(BunHttpServer.layer({ port, hostname })),
)

// runMain handles SIGINT/SIGTERM: layers close in reverse, threads get ThreadStopped.
BunRuntime.runMain(Layer.launch(ServerLive))
