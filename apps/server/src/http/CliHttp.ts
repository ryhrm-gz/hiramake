import { Effect, Layer, Redacted } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { CallerAuthorization, CallerUnknown, CliApi, CurrentCaller } from "@hiramake/protocol/cli";
import { CliAccess } from "../cli/CliAccess";
import { CliService } from "../cli/CliService";

const AuthorizationLive = Layer.effect(
  CallerAuthorization,
  Effect.gen(function* () {
    const access = yield* CliAccess;
    return CallerAuthorization.of({
      bearer: Effect.fnUntraced(function* (httpEffect, { credential }) {
        const caller = access.callerOf(Redacted.value(credential));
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
      listProjects: () => cli.listProjects.pipe(Effect.map((projects) => ({ projects }))),
      listWorktrees: ({ query }) =>
        CurrentCaller.use((caller) => cli.listWorktrees(caller, query.project)).pipe(
          Effect.map((worktrees) => ({ worktrees })),
        ),
      createWorktree: ({ payload }) => CurrentCaller.use((caller) => cli.createWorktree(caller, payload)),
      discardWorktree: ({ payload }) => CurrentCaller.use((caller) => cli.discardWorktree(caller, payload.path)),
      listThreads: ({ query }) =>
        CurrentCaller.use((caller) => cli.listThreads(caller, query.project)).pipe(
          Effect.map((threads) => ({ threads })),
        ),
      startThread: ({ payload }) => CurrentCaller.use((caller) => cli.startThread(caller, payload)),
      delegate: ({ payload }) => CurrentCaller.use((caller) => cli.delegate(caller, payload)),
      stopThread: ({ params }) => CurrentCaller.use((caller) => cli.stopThread(caller, params.threadId)),
      sendMessage: ({ params, payload }) =>
        CurrentCaller.use((caller) => cli.sendMessage(caller, params.threadId, payload.text)),
      usage: ({ query }) => CurrentCaller.use((caller) => cli.usage(caller, query.provider)),
      setUsageStop: ({ payload }) => CurrentCaller.use((caller) => cli.setUsageStop(caller, payload)),
      clearUsageStop: () => CurrentCaller.use(cli.clearUsageStop),
      readThread: ({ params, query }) => cli.readThread(params.threadId, query.last),
    });
  }),
);

/** The endpoints of `hrmk`. They ask for a caller's token themselves, in place of the server's (`RequestGuard`). */
export const CliHttpLive = HttpApiBuilder.layer(CliApi).pipe(
  Layer.provide(CliHandlers),
  Layer.provide(AuthorizationLive),
);
