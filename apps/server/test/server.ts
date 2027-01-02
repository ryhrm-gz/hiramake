import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer } from "effect";
import { HttpRouter } from "effect/http";
import type { ProviderKind } from "@hiramake/protocol";
import { CliAccess } from "../src/cli/CliAccess";
import { CliService } from "../src/cli/CliService";
import { McpConnections, type McpConnectionsOptions } from "../src/cli/McpConnections";
import { ArtifactPreview } from "../src/artifacts/ArtifactPreview";
import * as Database from "../src/store/Database";
import { ArtifactStore } from "../src/store/ArtifactStore";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitHub, GitHubCommand } from "../src/git/GitHub";
import { GitService } from "../src/git/GitService";
import { DiscardedChanges } from "../src/git/DiscardedChanges";
import { TurnCheckpoints } from "../src/git/TurnCheckpoints";
import { WorktreeChanges } from "../src/git/WorktreeChanges";
import { MainWorktreeSync } from "../src/git/MainWorktreeSync";
import { PullRequestService } from "../src/git/PullRequestService";
import { EventStreams } from "../src/http/EventStreams";
import { HttpLive } from "../src/http/Http";
import { ProjectAgents } from "../src/projects/ProjectAgents";
import { ProjectMemos } from "../src/projects/ProjectMemos";
import { ProjectRunner } from "../src/projects/ProjectRunner";
import { ProjectService } from "../src/projects/ProjectService";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { AgentCliService } from "../src/providers/AgentCliService";
import { OngoingNaming } from "../src/providers/OngoingNaming";
import { ProviderService } from "../src/providers/ProviderService";
import { UsageService } from "../src/providers/UsageService";
import { UsageStops } from "../src/providers/UsageStops";
import { AcpError, type AcpTransportFactory } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import type { ClaudeCli } from "../src/providers/ClaudeCli";
import { GrokAdapter } from "../src/providers/GrokAdapter";
import { ResourceMonitor } from "../src/host/ResourceMonitor";
import { TerminalService } from "../src/host/TerminalService";
import { WorktreeAutoDelete } from "../src/repositories/WorktreeAutoDelete";
import { WorktreeService } from "../src/repositories/WorktreeService";
import { WorktreeSetupService } from "../src/repositories/WorktreeSetupService";
import { tempAttachmentsLayer } from "./attachments";
import { hostLayer } from "./host";

interface TestServices {
  /** Claude's SDK. Without one, a test that runs Claude fails. */
  readonly query?: typeof query;
  /** Antigravity's agent. Without one, a test that runs it fails. */
  readonly acp?: AcpTransportFactory;
  /** Where Antigravity has its conversations. Without it there are none. */
  readonly conversations?: string;
  /** Grok's agent. Without one, a test that runs it fails. */
  readonly grok?: AcpTransportFactory;
  /** Where worktrees go. A test that makes some gives a folder that it deletes. */
  readonly worktreeRoot?: string;
  readonly db?: string;
  readonly sessionExists?: (sessionId: string) => Promise<boolean>;
  readonly claudeCli?: ClaudeCli;
  /** The agents' commands that are to be updated. Without them it is as if they were not installed. */
  readonly agentClis?: Partial<Record<ProviderKind, string>>;
  /** What the release server reports as the latest version of each CLI. Without it, none is fetched. */
  readonly fetchLatestCli?: (provider: ProviderKind) => Effect.Effect<string | null>;
  /** GitHub's CLI. Without one it is as if it were not installed. */
  readonly gh?: string;
  /** The other apps, and where their settings are. Without them none is installed, and the folders are empty ones. */
  readonly mcp?: Partial<McpConnectionsOptions>;
  /** Where phones connect, if the test opens the port. */
  readonly mobilePort?: number;
}

const unusedQuery = (() => {
  throw new Error("This test has no Claude");
}) as unknown as typeof query;

/** Never with the settings of the apps on this machine. */
const mcpConnections = (options: Partial<McpConnectionsOptions> = {}) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "hiramake-mcp-" });
      const none = "hiramake-test-no-app";
      return McpConnections.layer({
        stateDir: dir,
        isDefaultStateDir: true,
        bin: "/hrmk-bin",
        name: "hiramake",
        home: dir,
        applications: [],
        commands: { claude: none, codex: none, cursor: none },
        env: {},
        ...options,
      });
    }).pipe(Effect.orDie),
  );

const projects = Layer.unwrap(
  Effect.gen(function* () {
    const folders = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "hiramake-projects-" });
    return ProjectAgents.layer.pipe(
      Layer.provideMerge(ProjectService.layer({ folders })),
      Layer.provideMerge(ProjectRunner.layer),
      Layer.provideMerge(ProjectMemos.layer),
    );
  }).pipe(Effect.orDie),
);

/** Every service of the server, on an empty database. */
export const testServices = (options: TestServices = {}) =>
  Layer.mergeAll(
    RepositoryService.layer,
    WorktreeService.layer({ defaultRoot: options.worktreeRoot ?? join(tmpdir(), "hiramake-test-worktrees") }),
    GitActionService.layer,
    WorktreeChanges.layer,
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(GitService.layer, PullRequestService.layer)),
    Layer.provideMerge(Layer.mergeAll(MainWorktreeSync.layer, OngoingNaming.layer)),
    Layer.provide(GitHub.layer.pipe(Layer.provide(Layer.succeed(GitHubCommand, options.gh ?? "hiramake-test-no-gh")))),
    (services) => Layer.provideMerge(Layer.mergeAll(CliService.layer, projects, WorktreeAutoDelete.layer), services),
    (services) => Layer.provideMerge(ResourceMonitor.layer({ appPid: process.pid }), services),
    Layer.provideMerge(UsageStops.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        ProviderService.layer,
        UsageService.layer,
        AgentCliService.layer(
          {
            claude: "hiramake-test-no-claude",
            antigravity: "hiramake-test-no-agy",
            grok: "hiramake-test-no-grok",
            ...options.agentClis,
          },
          { fetchLatest: options.fetchLatestCli ?? (() => Effect.succeed(null)) },
        ),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(TurnCheckpoints.layer, DiscardedChanges.layer)),
    Layer.provideMerge(Layer.mergeAll(TerminalService.layer, WorktreeSetupService.layer)),
    Layer.provideMerge(ClaudeAdapter.layerWith(options.query ?? unusedQuery, options.sessionExists, options.claudeCli)),
    Layer.provideMerge(
      Layer.merge(
        AntigravityAdapter.layerWith(
          options.acp ?? (() => Effect.fail(new AcpError({ message: "This test has no Antigravity" }))),
          undefined,
          undefined,
          options.conversations,
        ),
        GrokAdapter.layerWith(options.grok ?? (() => Effect.fail(new AcpError({ message: "This test has no Grok" })))),
      ),
    ),
    Layer.provideMerge(EventStore.layer),
    Layer.provideMerge(Layer.mergeAll(ArtifactPreview.layer, ArtifactStore.layer)),
    Layer.provideMerge(tempAttachmentsLayer),
    Layer.provideMerge(mcpConnections(options.mcp)),
    Layer.provideMerge(CliAccess.layer({ url: "http://127.0.0.1", bin: "/hrmk-bin" })),
    Layer.provideMerge(Database.layer(options.db ?? ":memory:")),
    Layer.provideMerge(Git.layer),
    Layer.provideMerge(hostLayer(options.mobilePort)),
    Layer.provideMerge(BunServices.layer),
  );

/** `testServices` behind the API, on a port of its own, with a client for it. `routes` go next to the API's. */
export const testServer = (
  options: TestServices = {},
  routes: Layer.Layer<never, never, HttpRouter.HttpRouter> = Layer.empty,
) =>
  HttpRouter.serve(Layer.mergeAll(HttpLive, routes), { disableLogger: true, disableListenLog: true }).pipe(
    // As `main` does.
    Layer.tap(() => TerminalService.use((terminals) => Effect.addFinalizer(() => terminals.closeAllSockets))),
    Layer.provideMerge(testServices(options)),
    Layer.provide(EventStreams.layer),
    Layer.provideMerge(BunHttpServer.layerTest),
  );
