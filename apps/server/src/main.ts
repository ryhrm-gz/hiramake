import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect, Layer, Runtime } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { ArtifactPreview } from "./artifacts/ArtifactPreview";
import { ArtifactStore } from "./store/ArtifactStore";
import { AttachmentStore } from "./store/AttachmentStore";
import { CliAccess } from "./cli/CliAccess";
import { CliService } from "./cli/CliService";
import { McpConnections } from "./cli/McpConnections";
import { BranchNamingLive } from "./repositories/BranchNaming";
import * as Database from "./store/Database";
import { EventStore } from "./store/EventStore";
import { Git } from "./git/Git";
import { GitActionService } from "./git/GitActionService";
import { GitHub } from "./git/GitHub";
import { GitService } from "./git/GitService";
import { DiscardedChanges } from "./git/DiscardedChanges";
import { TurnCheckpoints } from "./git/TurnCheckpoints";
import { WorktreeChanges } from "./git/WorktreeChanges";
import { HostService } from "./host/HostService";
import { ResourceMonitor } from "./host/ResourceMonitor";
import { EventStreams } from "./http/EventStreams";
import { LoginCodes } from "./http/LoginCodes";
import { MobileAccess } from "./mobile/MobileAccess";
import { MobileListener } from "./mobile/MobileListener";
import { MobilePush } from "./mobile/MobilePush";
import { MainBranchWatchLive } from "./git/MainBranchWatch";
import { MainWorktreeSync } from "./git/MainWorktreeSync";
import { PullRequestService } from "./git/PullRequestService";
import { HttpLive } from "./http/Http";
import { readStart, reportReady } from "./ManagedStart";
import { ProjectAgents } from "./projects/ProjectAgents";
import { ProjectMemos } from "./projects/ProjectMemos";
import { ProjectRunner } from "./projects/ProjectRunner";
import { ProjectService } from "./projects/ProjectService";
import { RepositoryService } from "./repositories/RepositoryService";
import { AgentCliService } from "./providers/AgentCliService";
import { OngoingNaming } from "./providers/OngoingNaming";
import { ProviderService } from "./providers/ProviderService";
import { ThreadNamingLive } from "./providers/ThreadNaming";
import { UsageService } from "./providers/UsageService";
import { UsageStops } from "./providers/UsageStops";
import * as RequestGuard from "./http/RequestGuard";
import { AntigravityAdapter } from "./providers/AntigravityAdapter";
import { ClaudeAdapter } from "./providers/ClaudeAdapter";
import { GrokAdapter } from "./providers/GrokAdapter";
import { TerminalService } from "./host/TerminalService";
import * as WebFiles from "./http/WebFiles";
import { WorktreeAutoDelete } from "./repositories/WorktreeAutoDelete";
import { WorktreeService } from "./repositories/WorktreeService";
import { WorktreeSetupService } from "./repositories/WorktreeSetupService";

const { values: args } = parseArgs({
  options: {
    /** The folder with the built page. The app names the one in its bundle. */
    web: { type: "string", default: join(import.meta.dir, "../../web/dist/app") },
    /** The folder with `hrmk`, for the agents and terminals. */
    bin: { type: "string" },
  },
});
if (args.bin === undefined) throw new Error("--bin has to name the folder with hrmk");
const { bin } = args;
// Always the same one: what the UI keeps in `localStorage`, such as its open tabs, is kept by the port.
const port = Number(process.env.HIRAMAKE_PORT ?? 4100);
// This machine only: whoever has the token can run commands on it, and it goes over plain HTTP.
const hostname = process.env.HIRAMAKE_HOST ?? "127.0.0.1";
const stateDir = process.env.HIRAMAKE_HOME ?? join(homedir(), ".hiramake");
// Where new git worktrees go by default (`<root>/<repository>/<worktree>`); the app's settings can override it.
const worktreeRoot = process.env.HIRAMAKE_WORKTREE_ROOT ?? join(homedir(), "hiramake");
// The agents the user installed, from the PATH unless told otherwise.
const claudeBin = process.env.HIRAMAKE_CLAUDE_BIN ?? "claude";
const agyBin = process.env.HIRAMAKE_AGY_BIN ?? "agy";
const grokBin = process.env.HIRAMAKE_GROK_BIN ?? "grok";
// Where the UI is when the server does not serve it: in development, the Rsbuild dev server.
const webUrl = process.env.HIRAMAKE_WEB_URL;
const isDefaultStateDir = process.env.HIRAMAKE_HOME === undefined;
// Has a name of its own in the settings of other apps, or it would take the place of the built app.
const isDevelopment = webUrl !== undefined;
/** Of the links that open the app. */
const scheme = isDevelopment ? "hiramake-dev" : "hiramake";
// These configure this server alone; remove them so agents and terminals don't inherit them (e.g. when developing hiramake).
for (const key of [
  "HIRAMAKE_PORT",
  "HIRAMAKE_HOST",
  "HIRAMAKE_HOME",
  "HIRAMAKE_WORKTREE_ROOT",
  "HIRAMAKE_CLAUDE_BIN",
  "HIRAMAKE_AGY_BIN",
  "HIRAMAKE_GROK_BIN",
  "HIRAMAKE_WEB_URL",
  "HIRAMAKE_LANGUAGE",
]) {
  delete process.env[key];
}
// Set when hiramake was started from an app that runs Claude Code. Claude Code saves it with each session, and the Claude
// app lists the sessions of apps it does not know, but not those of the Agent SDK, which names itself if this is unset.
delete process.env.CLAUDE_CODE_ENTRYPOINT;
mkdirSync(stateDir, { recursive: true });

/** What the agents and the user do with projects, and the server by itself. */
const ProjectsLive = ProjectAgents.layer.pipe(
  Layer.provideMerge(ProjectService.layer({ folders: join(stateDir, "projects") })),
  Layer.provideMerge(ProjectRunner.layer),
  Layer.provideMerge(ProjectMemos.layer),
);

const ServicesLive = Layer.mergeAll(
  BranchNamingLive,
  Layer.mergeAll(CliService.layer, ProjectsLive).pipe(Layer.provideMerge(GitActionService.layer)),
  McpConnections.layer({
    stateDir,
    isDefaultStateDir,
    bin,
    name: scheme,
    home: homedir(),
    applications: ["/Applications", join(homedir(), "Applications")],
    commands: { claude: claudeBin, codex: "codex", cursor: "cursor-agent" },
    env: process.env,
  }),
  MainBranchWatchLive,
  MainWorktreeSync.schedule,
  PullRequestService.watch,
  WorktreeAutoDelete.watch,
  ResourceMonitor.layer({ appPid: process.ppid }),
  ThreadNamingLive,
).pipe(
  Layer.provideMerge(WorktreeAutoDelete.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      RepositoryService.layer,
      WorktreeService.layer({ defaultRoot: worktreeRoot }),
      WorktreeChanges.layer,
    ).pipe(Layer.provideMerge(Layer.mergeAll(GitService.layer, PullRequestService.layer))),
  ),
  Layer.provideMerge(Layer.mergeAll(MainWorktreeSync.layer, OngoingNaming.layer)),
  Layer.provide(GitHub.layer),
  Layer.provideMerge(Layer.mergeAll(TerminalService.layer, WorktreeSetupService.layer, HostService.layer)),
  Layer.provideMerge(UsageStops.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      ProviderService.layer,
      UsageService.layer,
      AgentCliService.layer({ claude: claudeBin, antigravity: agyBin, grok: grokBin }),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(TurnCheckpoints.layer, DiscardedChanges.layer)),
  Layer.provideMerge(Git.layer),
  Layer.provideMerge(ClaudeAdapter.layer({ command: claudeBin, stateDir })),
  Layer.provideMerge(AntigravityAdapter.layer({ command: agyBin })),
  Layer.provideMerge(GrokAdapter.layer({ command: grokBin })),
  Layer.provideMerge(EventStore.layer),
  Layer.provideMerge(Layer.mergeAll(ArtifactPreview.layer, ArtifactStore.layer)),
  Layer.provideMerge(AttachmentStore.layer(join(stateDir, "attachments"))),
  Layer.provideMerge(CliAccess.layer({ url: `http://${hostname}:${port}`, bin })),
  Layer.provide(Database.layer(join(stateDir, "state.sqlite")).pipe(Layer.orDie)),
  Layer.provideMerge(MobileAccess.layer({ stateDir, port: port + 10, scheme })),
  Layer.provide(BunServices.layer),
);

const WebLive = webUrl === undefined ? WebFiles.layer(args.web) : Layer.empty;

const serverLayer = (token: string) =>
  HttpRouter.serve(
    Layer.mergeAll(
      HttpLive,
      WebLive,
      RequestGuard.layer({
        tokens: Effect.succeed([token]),
        webOrigin: webUrl === undefined ? undefined : new URL(webUrl).origin,
        hostname,
      }),
    ),
    // The app shows the end of the output when the server fails, which each request's line would push out.
    { disableLogger: true },
  ).pipe(
    Layer.tap(() =>
      Effect.gen(function* () {
        const terminals = yield* TerminalService;
        const streams = yield* EventStreams;
        yield* Effect.addFinalizer(() => Effect.andThen(terminals.closeAllSockets, streams.closeAll));
      }),
    ),
    Layer.provide(EventStreams.layer),
    // In development too the phone gets a built page: the dev server is for this machine alone.
    Layer.merge(MobileListener.layer({ web: args.web })),
    Layer.merge(MobilePush.layer),
    Layer.provide(ServicesLive),
  );

const program = Effect.gen(function* () {
  const { token, closed } = yield* readStart;
  yield* serverLayer(token).pipe(
    Layer.tap(() => HttpServer.addressFormattedWith((url) => reportReady(url, webUrl ?? url))),
    Layer.provide(LoginCodes.layer),
    // Not the default 20 seconds for open requests: the threads are only stopped after the wait, and the app does not
    // wait for longer than ten. A request that takes long is not cut off either, as one that waits for a teardown.
    Layer.provide(BunHttpServer.layer({ port, hostname, gracefulShutdownTimeout: "1 second", idleTimeout: 0 })),
    Layer.launch,
    Effect.raceFirst(closed),
  );
});

// runMain handles SIGINT/SIGTERM: layers close in reverse, threads get ThreadStopped. So they do when stdin
// closes. By default a program that just ends does not call `process.exit`, and `bun --watch` then stays,
// waiting for the next change.
BunRuntime.runMain(program, { teardown: (exit) => Runtime.defaultTeardown(exit, (code) => process.exit(code)) });
