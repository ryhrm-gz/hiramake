import { Effect, Layer, Schedule, Schema, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import {
  Api,
  EventMessage,
  isImageAttachment,
  NotificationMessage,
  orderedRepositories,
  TurnNotFound,
} from "@hiramake/protocol";
import { ARTIFACT_HEADERS, artifactPage, missingArtifactPage } from "../artifacts/artifactPage";
import { ArtifactStore } from "../store/ArtifactStore";
import { AttachmentStore } from "../store/AttachmentStore";
import { EventStore } from "../store/EventStore";
import { GitActionService } from "../git/GitActionService";
import { GitService } from "../git/GitService";
import { TurnCheckpoints } from "../git/TurnCheckpoints";
import { WorktreeChanges } from "../git/WorktreeChanges";
import { HostService } from "../host/HostService";
import { ResourceMonitor } from "../host/ResourceMonitor";
import { setServerLanguage } from "../host/ServerLanguage";
import { McpConnections } from "../cli/McpConnections";
import { CliHttpLive } from "./CliHttp";
import { EventStreams } from "./EventStreams";
import { LoginCodes } from "./LoginCodes";
import { McpHttpLive } from "./McpHttp";
import { callersToken } from "./RequestGuard";
import { MobileAccess } from "../mobile/MobileAccess";
import { MainWorktreeSync } from "../git/MainWorktreeSync";
import { PullRequestService } from "../git/PullRequestService";
import { ProjectMemos } from "../projects/ProjectMemos";
import { ProjectRunner } from "../projects/ProjectRunner";
import { ProjectService } from "../projects/ProjectService";
import { RepositoryService } from "../repositories/RepositoryService";
import { AgentCliService } from "../providers/AgentCliService";
import { notifications } from "../providers/notifications";
import { OngoingNaming } from "../providers/OngoingNaming";
import { ProviderService } from "../providers/ProviderService";
import { searchThreads } from "../providers/threadSearch";
import { UsageService } from "../providers/UsageService";
import { UsageStops } from "../providers/UsageStops";
import { TerminalService } from "../host/TerminalService";
import { WorktreeAutoDelete } from "../repositories/WorktreeAutoDelete";
import { WorktreeService } from "../repositories/WorktreeService";
import { WorktreeSetupService } from "../repositories/WorktreeSetupService";

const LoginHandlers = HttpApiBuilder.group(
  Api,
  "login",
  Effect.fn(function* (handlers) {
    const codes = yield* LoginCodes;
    return handlers.handleAll({
      createLoginCode: () =>
        callersToken.pipe(
          Effect.flatMap(codes.create),
          Effect.map((code) => ({ code })),
        ),
      login: ({ payload }) => codes.redeem(payload.code).pipe(Effect.map((token) => ({ token }))),
    });
  }),
);

const HostHandlers = HttpApiBuilder.group(
  Api,
  "host",
  Effect.fn(function* (handlers) {
    const host = yield* HostService;
    const resources = yield* ResourceMonitor;
    return handlers.handleAll({
      getHost: () => Effect.succeed({ homeDir: host.homeDir }),
      getResources: () => resources.read,
      stopResources: ({ payload }) => resources.stop(payload),
      pickDirectory: () => host.pickDirectory.pipe(Effect.map((path) => ({ path }))),
      pickNewFolder: () => host.pickNewFolder.pipe(Effect.map((path) => ({ path }))),
      listFolders: ({ query }) => host.listFolders(query.path),
      openInEditor: ({ payload }) => host.openInEditor(payload.path),
      openInTerminal: ({ payload }) => host.openInTerminal(payload.path),
      setLanguage: ({ payload }) => Effect.sync(() => setServerLanguage(payload.language)),
    });
  }),
);

/** Every endpoint of the shared HttpApi's threads, mapped onto ProviderService and the log. */
const ThreadsHandlers = HttpApiBuilder.group(
  Api,
  "threads",
  Effect.fn(function* (handlers) {
    const threads = yield* ProviderService;
    const store = yield* EventStore;
    const turns = yield* TurnCheckpoints;
    const usageStops = yield* UsageStops;
    return handlers.handleAll({
      getThreadEvents: ({ params, query }) =>
        store.threadEvents(params.threadId, query.after).pipe(Effect.map((events) => ({ events }))),
      searchThreads: ({ query: { writable, ...search } }) =>
        searchThreads(store, { ...search, writable: writable === "true" }).pipe(Effect.map((threads) => ({ threads }))),
      getToolOutput: ({ params }) => store.toolOutput(params.seq),
      startThread: ({ payload }) => threads.startThread(payload),
      sendTurn: ({ params, payload }) => threads.sendTurn(params.threadId, payload),
      steerTurn: ({ params, payload }) => threads.steerTurn(params.threadId, payload),
      queueMessage: ({ params, payload }) => threads.queueMessage(params.threadId, payload),
      sendQueuedMessage: ({ params }) => threads.sendQueuedMessage(params.threadId, params.messageId),
      removeQueuedMessage: ({ params }) => threads.removeQueuedMessage(params.threadId, params.messageId),
      interrupt: ({ params }) => threads.interrupt(params.threadId),
      clearUsageStop: ({ params }) => usageStops.clear(params.threadId),
      setUsageResume: ({ params, payload }) => usageStops.setResume(params.threadId, payload.resume),
      continueStoppedThread: ({ params }) => usageStops.continueNow(params.threadId),
      respondToApproval: ({ params, payload }) => threads.respondToApproval(params.threadId, params.requestId, payload),
      markThreadRead: ({ params: { threadId } }) =>
        store.appendFrom(({ threads }) =>
          threads.get(threadId)?.unread === true ? [{ _tag: "ThreadRead", threadId }] : [],
        ),
      getRewindOutlook: ({ params: { threadId }, query: { turnId } }) =>
        Effect.gen(function* () {
          const events = yield* store.threadEvents(threadId, 0);
          if (!events.some(({ event }) => event._tag === "TurnStarted" && event.turnId === turnId)) {
            return yield* new TurnNotFound({ threadId, turnId });
          }
          return yield* turns.outlook({ threadId, turnId });
        }),
      rewindThread: ({ params, payload }) => threads.rewindThread(params.threadId, payload.turnId),
      deleteThread: ({ params }) => threads.deleteThread(params.threadId),
      setModel: ({ params, payload }) => threads.setModel(params.threadId, payload.model),
      setEffort: ({ params, payload }) => threads.setEffort(params.threadId, payload.effort),
      countRunningThreads: () =>
        store.workspace.pipe(
          Effect.map(({ threads }) => ({
            count: [...threads.values()].filter((thread) => thread.status === "running").length,
          })),
        ),
    });
  }),
);

const AttachmentsHandlers = HttpApiBuilder.group(
  Api,
  "attachments",
  Effect.fn(function* (handlers) {
    const attachments = yield* AttachmentStore;
    return handlers.handleAll({
      uploadAttachment: ({ query, payload }) => attachments.save({ ...query, bytes: payload }),
    });
  }),
);

const RepositoriesHandlers = HttpApiBuilder.group(
  Api,
  "repositories",
  Effect.fn(function* (handlers) {
    const store = yield* EventStore;
    const repositories = yield* RepositoryService;
    const worktrees = yield* WorktreeService;
    const autoDelete = yield* WorktreeAutoDelete;
    const setup = yield* WorktreeSetupService;
    return handlers.handleAll({
      listRepositories: () =>
        store.workspace.pipe(Effect.map((workspace) => ({ repositories: orderedRepositories(workspace) }))),
      addRepository: ({ payload }) => repositories.addRepository(payload.cwd, { initGit: payload.initGit }),
      createRepository: ({ payload }) => repositories.createRepository(payload.cwd),
      removeRepository: ({ query }) => repositories.removeRepository(query.cwd),
      renameRepository: ({ payload }) => repositories.renameRepository(payload.cwd, payload.name),
      updateRepositoryCommands: ({ payload }) => repositories.updateCommands(payload.cwd, payload.commands),
      changeRepositoryIcon: ({ payload }) => repositories.changeIcon(payload.cwd, payload.icon),
      createWorktree: ({ payload }) => worktrees.createWorktree(payload.repositoryCwd),
      runWorktreeSetup: ({ payload }) => setup.run(payload.path),
      removeWorktree: ({ query }) =>
        worktrees.removeWorktree(query.path, { skipTeardown: query.skipTeardown === "true" }),
      discardWorktree: ({ payload }) => worktrees.discardWorktree(payload.path),
      reportShownWorktree: ({ payload }) => autoDelete.setShown(payload.clientId, payload.path),
    });
  }),
);

const ProjectsHandlers = HttpApiBuilder.group(
  Api,
  "projects",
  Effect.fn(function* (handlers) {
    const projects = yield* ProjectService;
    const runner = yield* ProjectRunner;
    const memos = yield* ProjectMemos;
    return handlers.handleAll({
      createProject: ({ payload }) => projects.create(payload),
      updateProject: ({ params, payload }) => projects.update(params.projectId, payload),
      lookAtProjects: () => runner.lookAnew,
      deleteProject: ({ params }) => projects.delete(params.projectId),
      pauseProject: ({ params }) => projects.pause(params.projectId),
      resumeProject: ({ params }) => projects.resume(params.projectId),
      setProjectUsageResume: ({ params, payload }) => projects.setUsageResume(params.projectId, payload.resume),
      startProjectThreads: ({ params, payload }) => projects.startThreads(params.projectId, payload.itemIds),
      declineProjectThread: ({ params }) => projects.declineThread(params.projectId, params.itemId),
      completeProjectThread: ({ params, payload }) =>
        projects.completeThread(params.projectId, params.itemId, payload.completed),
      clearProjectWaits: ({ params }) => projects.clearWaits(params.projectId),
      settleProjectActions: ({ params, payload }) => projects.settleActions(params.projectId, payload),
      getProjectMemo: ({ params }) =>
        memos.versions(params.projectId, params.memoId).pipe(Effect.map((versions) => ({ versions }))),
      saveProjectMemo: ({ params, payload }) => memos.save(params.projectId, { ...payload, by: null }),
      deleteProjectMemo: ({ params }) => memos.delete(params.projectId, params.memoId),
      getProjectUsage: ({ params }) => projects.usage(params.projectId).pipe(Effect.map((threads) => ({ threads }))),
    });
  }),
);

const SettingsHandlers = HttpApiBuilder.group(
  Api,
  "settings",
  Effect.fn(function* (handlers) {
    const store = yield* EventStore;
    const worktrees = yield* WorktreeService;
    return handlers.handleAll({
      getSettings: () => store.workspace.pipe(Effect.map(({ settings }) => ({ settings }))),
      updateSettings: ({ payload }) => worktrees.updateSettings(payload),
    });
  }),
);

const McpConnectionsHandlers = HttpApiBuilder.group(
  Api,
  "mcpConnections",
  Effect.fn(function* (handlers) {
    const connections = yield* McpConnections;
    return handlers.handleAll({
      getMcpConnections: () => connections.list,
      setMcpConnection: ({ params, payload }) => connections.setConnected(params.app, payload.connected),
    });
  }),
);

const ProvidersHandlers = HttpApiBuilder.group(
  Api,
  "providers",
  Effect.fn(function* (handlers) {
    const providers = yield* ProviderService;
    const usage = yield* UsageService;
    const clis = yield* AgentCliService;
    return handlers.handleAll({
      listProviderModels: () => providers.listProviderModels(),
      refreshProviderModels: () => providers.listProviderModels({ refresh: true }),
      getProviderModels: ({ params }) => providers.getProviderModels(params.provider),
      listProviderSkills: ({ params, query }) =>
        providers
          .listProviderSkills(params.provider, query.cwd, { current: query.current !== undefined })
          .pipe(Effect.map((skills) => ({ skills }))),
      listAgentClis: () => clis.list.pipe(Effect.map((clis) => ({ clis }))),
      updateAgentCli: ({ params }) => clis.update(params.provider),
      getProviderUsage: ({ params }) => usage.read(params.provider),
    });
  }),
);

const GitHandlers = HttpApiBuilder.group(
  Api,
  "git",
  Effect.fn(function* (handlers) {
    const git = yield* GitService;
    const changes = yield* WorktreeChanges;
    const actions = yield* GitActionService;
    const mainWorktrees = yield* MainWorktreeSync;
    const pullRequests = yield* PullRequestService;
    return handlers.handleAll({
      getGitStatus: ({ query }) => git.getStatus(query.path),
      getGitDiff: ({ query }) => git.getDiff(query),
      getGitBranchChanges: ({ query }) => git.getBranchChanges(query.path),
      getGitChanges: ({ query }) => changes.changes(query.path),
      getGitTurns: ({ query }) => changes.turns(query.path),
      getGitCommits: ({ query }) => changes.commits(query.path),
      compareGit: ({ payload }) => changes.compare(payload),
      readPastFile: ({ query }) => changes.pastFile(query),
      reviewFile: ({ payload }) => changes.review(payload),
      putBackFiles: ({ payload }) => changes.putBack(payload),
      searchFiles: ({ query }) => git.searchFiles(query.path, query.query).pipe(Effect.map((entries) => ({ entries }))),
      listFiles: ({ query }) => git.listFiles(query.path),
      listFolder: ({ query }) => git.listFolder(query.path, query.folder).pipe(Effect.map((entries) => ({ entries }))),
      readFile: ({ query }) => git.readFile(query.path, query.file),
      pushBranch: ({ payload }) =>
        git.push(payload.path).pipe(Effect.tap(() => pullRequests.startRefresh(payload.path))),
      mergeIntoBase: ({ payload }) => git.mergeIntoBase(payload.path),
      mergeFromBase: ({ payload }) => git.mergeFromBase(payload.path),
      pullMainWorktrees: () => mainWorktrees.startPull,
      sendGitAction: ({ params, payload }) => actions.send({ ...params, ...payload }),
      startGitAction: ({ payload }) => actions.start(payload),
    });
  }),
);

const PullRequestsHandlers = HttpApiBuilder.group(
  Api,
  "pullRequests",
  Effect.fn(function* (handlers) {
    const pullRequests = yield* PullRequestService;
    return handlers.handleAll({
      getPullRequest: ({ query }) => pullRequests.peek(query.path),
      refreshPullRequest: ({ payload }) => pullRequests.refresh(payload.path),
      mergePullRequest: ({ payload }) => pullRequests.merge(payload),
      cancelAutoMerge: ({ payload }) => pullRequests.cancelAutoMerge(payload),
      markPullRequestReady: ({ payload }) => pullRequests.markReady(payload),
      rerunFailedChecks: ({ payload }) => pullRequests.rerunFailedChecks(payload),
    });
  }),
);

const TerminalsHandlers = HttpApiBuilder.group(
  Api,
  "terminals",
  Effect.fn(function* (handlers) {
    const terminals = yield* TerminalService;
    return handlers.handleAll({
      listTerminals: ({ query }) => terminals.list(query.cwd).pipe(Effect.map((list) => ({ terminals: list }))),
      openTerminal: ({ params, payload }) => terminals.open({ ...params, ...payload }),
      startRun: ({ payload }) => terminals.run(payload.cwd, payload.runId),
      stopTerminal: ({ params }) => terminals.stop(params.terminalId),
      closeTerminal: ({ params }) => terminals.close(params.terminalId),
    });
  }),
);

const MobileHandlers = HttpApiBuilder.group(
  Api,
  "mobile",
  Effect.fn(function* (handlers) {
    const mobile = yield* MobileAccess;
    return handlers.handleAll({
      getMobile: () => mobile.state,
      updateMobile: ({ payload }) => mobile.update(payload),
      startPairing: () => mobile.startPairing,
      stopPairing: () => mobile.stopPairing,
      renameDevice: ({ params, payload }) => mobile.renameDevice(params.deviceId, payload.name),
      removeDevice: ({ params }) => mobile.removeDevice(params.deviceId),
    });
  }),
);

const DeviceHandlers = HttpApiBuilder.group(
  Api,
  "device",
  Effect.fn(function* (handlers) {
    const mobile = yield* MobileAccess;
    return handlers.handleAll({
      pair: ({ payload }) => mobile.pair(payload.code, payload.name),
      getMobileHost: () => mobile.host,
      setPushAddress: ({ payload }) => Effect.flatMap(callersToken, (token) => mobile.setPushAddress(token, payload)),
      leave: () => Effect.flatMap(callersToken, mobile.leave),
    });
  }),
);

/**
 * GET /attachments/:id — the file, for an `<img>`. Pass `?thumbnail=1` for a downscaled preview. Its type comes from
 * whoever uploaded it, so a browser must neither guess another one nor run the file as a page.
 */
const AttachmentRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const attachments = yield* AttachmentStore;
    yield* router.add(
      "GET",
      "/attachments/:id",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { id } = yield* HttpRouter.params;
        const thumbnail = new URL(request.url, "http://host").searchParams.get("thumbnail") === "1";
        const result = thumbnail
          ? yield* attachments.readThumbnail(id ?? "")
          : yield* attachments.read(id ?? "").pipe(
              Effect.map(({ attachment, bytes }) => ({
                mimeType: isImageAttachment(attachment) ? attachment.mimeType : "application/octet-stream",
                bytes,
              })),
            );
        return HttpServerResponse.uint8Array(result.bytes, {
          contentType: result.mimeType,
          headers: {
            "cache-control": "private, max-age=31536000, immutable",
            "content-security-policy": "sandbox",
            "x-content-type-options": "nosniff",
          },
        });
      }).pipe(
        Effect.catchTag("AttachmentNotFound", () =>
          Effect.succeed(HttpServerResponse.text("Attachment not found", { status: 404 })),
        ),
      ),
    );
  }),
);

/** GET /git/file-raw?path=...&file=... — serves a worktree image directly so the page never holds multi-MB base64 strings. */
const WorktreeImageRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const git = yield* GitService;
    yield* router.add(
      "GET",
      "/git/file-raw",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const params = new URL(request.url, "http://host").searchParams;
        const worktreePath = params.get("path");
        const file = params.get("file");
        if (worktreePath === null || file === null) {
          return HttpServerResponse.text("Missing path or file", { status: 400 });
        }
        const { mimeType, bytes } = yield* git.readImage(worktreePath, file);
        return HttpServerResponse.uint8Array(bytes, {
          contentType: mimeType,
          headers: {
            "cache-control": "private, no-cache",
            "content-security-policy": "sandbox",
            "x-content-type-options": "nosniff",
          },
        });
      }).pipe(
        Effect.catchTag(
          ["WorktreeNotFound", "NotAGitRepository", "InvalidGitFilePath", "FileNotFound", "FileReadFailed"],
          () => Effect.succeed(HttpServerResponse.text("File not found", { status: 404 })),
        ),
      ),
    );
  }),
);

/** GET /artifacts/:id — a page an agent made, for its frame in the UI. */
const ArtifactRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const artifacts = yield* ArtifactStore;
    yield* router.add(
      "GET",
      "/artifacts/:id",
      Effect.gen(function* () {
        const { id } = yield* HttpRouter.params;
        const html = yield* artifacts.read(id ?? "");
        return HttpServerResponse.html(artifactPage(html)).pipe(HttpServerResponse.setHeaders(ARTIFACT_HEADERS));
      }).pipe(
        Effect.catchTag("ArtifactNotFound", () =>
          Effect.succeed(
            HttpServerResponse.html(missingArtifactPage()).pipe(
              HttpServerResponse.setHeaders({ ...ARTIFACT_HEADERS, "cache-control": "no-store" }),
              HttpServerResponse.setStatus(404),
            ),
          ),
        ),
      ),
    );
  }),
);

/** Each message as a Server-Sent Event with its JSON, until the server stops. */
const eventStream = <A, I>(
  streams: EventStreams["Service"],
  messages: Stream.Stream<A>,
  schema: Schema.Codec<A, I>,
) => {
  const encode = Schema.encodeSync(Schema.fromJsonString(schema));
  const events = messages.pipe(
    Stream.map((message) =>
      Sse.encoder.write({ _tag: "Event", id: undefined, event: "message", data: encode(message) }),
    ),
  );
  // Comment lines, as the apps take a server that is silent for 20 seconds for gone (`ServerClient.swift`).
  const keepAlive = Stream.fromEffectSchedule(Effect.succeed(": ping\n\n"), Schedule.spaced("5 seconds"));
  return HttpServerResponse.stream(streams.untilClosed(Stream.encodeText(Stream.merge(events, keepAlive))), {
    contentType: "text/event-stream",
    headers: { "cache-control": "no-cache" },
  });
};

const EventsQuery = Schema.Struct({
  after: Schema.optional(Schema.NumberFromString),
  threadId: Schema.optional(Schema.String),
  clientId: Schema.optional(Schema.String),
});

/**
 * Events as Server-Sent Events: GET /events, with a `GitRefsUpdated` when a pull changed git, a `PullRequestUpdated`
 * when GitHub told something new, a `TerminalsUpdated` when a terminal started or ended and a `NamingUpdated` with what
 * is being named, or
 * GET /events?threadId=...&after=<seq> for one thread's.
 */
const EventsRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const store = yield* EventStore;
    const mainWorktrees = yield* MainWorktreeSync;
    const pullRequests = yield* PullRequestService;
    const terminals = yield* TerminalService;
    const naming = yield* OngoingNaming;
    const autoDelete = yield* WorktreeAutoDelete;
    const streams = yield* EventStreams;

    yield* router.add(
      "GET",
      "/events",
      Effect.gen(function* () {
        const query = yield* HttpServerRequest.schemaSearchParams(EventsQuery);
        const base =
          query.threadId === undefined
            ? store.stream.pipe(
                Stream.merge(mainWorktrees.updates),
                Stream.merge(pullRequests.updates),
                Stream.merge(terminals.updates),
                Stream.merge(naming.updates),
              )
            : store.threadStream(query.threadId, query.after ?? 0);
        const messages =
          query.threadId === undefined && query.clientId !== undefined
            ? base.pipe(Stream.ensuring(autoDelete.disconnectClient(query.clientId)))
            : base;
        return eventStream(streams, messages, EventMessage);
      }).pipe(
        Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.text("invalid query", { status: 400 }))),
      ),
    );
  }),
);

/**
 * GET /notifications — for the app: the threads that wait for the user, and what happens in any thread and pull request
 * from now on.
 */
const NotificationsRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const store = yield* EventStore;
    const pullRequests = yield* PullRequestService;
    const streams = yield* EventStreams;
    yield* router.add(
      "GET",
      "/notifications",
      Effect.sync(() =>
        eventStream(streams, Stream.merge(notifications(store.stream), pullRequests.notices), NotificationMessage),
      ),
    );
  }),
);

const TerminalWsRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const terminals = yield* TerminalService;

    yield* router.add(
      "GET",
      "/terminals/:terminalId/ws",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const params = yield* HttpRouter.params;
        const terminalId = params.terminalId;
        if (!terminalId || !(yield* terminals.has(terminalId))) {
          return HttpServerResponse.text("Terminal not found", { status: 404 });
        }
        const socket = yield* request.upgrade;
        yield* terminals.attach(terminalId, socket).pipe(Effect.catchTag("TerminalNotFound", () => Effect.void));
        return HttpServerResponse.empty();
      }).pipe(
        Effect.catchTag("HttpServerError", () =>
          Effect.succeed(HttpServerResponse.text("WebSocket upgrade failed", { status: 400 })),
        ),
      ),
    );
  }),
);

export const HttpLive = Layer.mergeAll(
  HttpApiBuilder.layer(Api).pipe(
    Layer.provide(
      Layer.mergeAll(
        LoginHandlers,
        HostHandlers,
        ThreadsHandlers,
        AttachmentsHandlers,
        RepositoriesHandlers,
        ProjectsHandlers,
        SettingsHandlers,
        McpConnectionsHandlers,
        ProvidersHandlers,
        GitHandlers,
        PullRequestsHandlers,
        TerminalsHandlers,
        MobileHandlers,
        DeviceHandlers,
      ),
    ),
  ),
  CliHttpLive,
  McpHttpLive,
  ArtifactRoute,
  AttachmentRoute,
  WorktreeImageRoute,
  EventsRoute,
  NotificationsRoute,
  TerminalWsRoute,
);
