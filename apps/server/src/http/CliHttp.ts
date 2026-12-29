import { Effect, Layer, Option, Redacted, Result, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { McpApp } from "@hiramake/protocol";
import { APP_HEADER, CallerAuthorization, CallerUnknown, CliApi, CurrentCaller } from "@hiramake/protocol/cli";
import { CliAccess } from "../cli/CliAccess";
import { CliService } from "../cli/CliService";
import { McpAppNames, McpConnections } from "../cli/McpConnections";

const isKnownApp = Schema.is(McpApp);
const MAX_APP_NAME_CHARS = 40;

/** What the user reads of the app that calls: the name of one hiramake knows, or what it calls itself. */
const appName = (header: string | undefined): string => {
  const decoded = header === undefined ? Option.none() : Result.getSuccess(Result.try(() => decodeURIComponent(header)));
  const said = Option.getOrElse(decoded, () => "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  if (isKnownApp(said)) return McpAppNames[said];
  return said.slice(0, MAX_APP_NAME_CHARS).toWellFormed() || "MCP";
};

const AuthorizationLive = Layer.effect(
  CallerAuthorization,
  Effect.gen(function* () {
    const access = yield* CliAccess;
    const connections = yield* McpConnections;
    return CallerAuthorization.of({
      bearer: Effect.fnUntraced(function* (httpEffect, { credential }) {
        const token = Redacted.value(credential);
        if (token === access.app.token) {
          const { headers } = yield* HttpServerRequest.HttpServerRequest;
          const name = appName(headers[APP_HEADER]);
          yield* connections.used(name);
          return yield* Effect.provideService(httpEffect, CurrentCaller, { _tag: "App", name });
        }
        const caller = access.callerOf(token);
        if (caller === undefined) {
          return yield* new CallerUnknown({
            message: "hiramake was restarted. Reopen the thread or terminal",
          });
        }
        return yield* Effect.provideService(httpEffect, CurrentCaller, caller);
      }),
    });
  }),
);

const CliHandlers = HttpApiBuilder.group(
  CliApi,
  "cli",
  Effect.fn(function* (handlers) {
    const cli = yield* CliService;
    return handlers.handleAll({
      status: () => CurrentCaller.use(cli.status),
      listRepositories: () => cli.listRepositories.pipe(Effect.map((repositories) => ({ repositories }))),
      addRepository: ({ payload }) => CurrentCaller.use((caller) => cli.addRepository(caller, payload.path)),
      listProjects: () => cli.listProjects.pipe(Effect.map((projects) => ({ projects }))),
      listModels: () => cli.listModels.pipe(Effect.map((agents) => ({ agents }))),
      listWorktrees: ({ query }) =>
        CurrentCaller.use((caller) => cli.listWorktrees(caller, query.repository)).pipe(
          Effect.map((worktrees) => ({ worktrees })),
        ),
      createWorktree: ({ payload }) => CurrentCaller.use((caller) => cli.createWorktree(caller, payload)),
      discardWorktree: ({ payload }) => CurrentCaller.use((caller) => cli.discardWorktree(caller, payload.path)),
      listThreads: ({ query }) =>
        CurrentCaller.use((caller) => cli.listThreads(caller, query.repository)).pipe(
          Effect.map((threads) => ({ threads })),
        ),
      startThread: ({ payload }) => CurrentCaller.use((caller) => cli.startThread(caller, payload)),
      delegate: ({ payload }) => CurrentCaller.use((caller) => cli.delegate(caller, payload)),
      stopThread: ({ params }) => CurrentCaller.use((caller) => cli.stopThread(caller, params.threadId)),
      sendMessage: ({ params, payload }) =>
        CurrentCaller.use((caller) => cli.sendMessage(caller, params.threadId, payload)),
      runGitAction: ({ payload }) => CurrentCaller.use((caller) => cli.runGitAction(caller, payload)),
      usage: ({ query }) => CurrentCaller.use((caller) => cli.usage(caller, query.provider)),
      setUsageStop: ({ payload }) => CurrentCaller.use((caller) => cli.setUsageStop(caller, payload)),
      clearUsageStop: () => CurrentCaller.use(cli.clearUsageStop),
      readThread: ({ params, query }) =>
        cli.readThread(params.threadId, { last: query.last, activity: query.activity !== undefined }),
      readTerminal: ({ params, query }) =>
        CurrentCaller.use((caller) => cli.readTerminal(caller, params.name, query.last)),
      waitThread: ({ params, query }) =>
        CurrentCaller.use((caller) => cli.waitThread(caller, params.threadId, query.seconds)),
      answerQuestion: ({ params, payload }) =>
        CurrentCaller.use((caller) =>
          cli.answerQuestion(caller, params.threadId, params.requestId, payload.answers),
        ),
      answerApproval: ({ params, payload }) =>
        CurrentCaller.use((caller) =>
          cli.answerApproval(caller, params.threadId, params.requestId, payload.decision),
        ),
    });
  }),
);

/** The endpoints of `hrmk`. They ask for a caller's token themselves, in place of the server's (`RequestGuard`). */
export const CliHttpLive = HttpApiBuilder.layer(CliApi).pipe(
  Layer.provide(CliHandlers),
  Layer.provide(AuthorizationLive),
);
