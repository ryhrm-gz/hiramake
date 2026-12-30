import { homedir } from "node:os";
import { join } from "node:path";
import { Config, Context, Effect, FileSystem, flow, Layer, Option, Schedule, Schema, Semaphore } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { APP_HEADER, CliApi, MCP_ACCESS_FILE, McpAccessFile } from "@hiramake/protocol/cli";
import { environment, HrmkError, withoutTimeout } from "./Server";

/** The app that this `hrmk` came along in, which `build.ts` has the script say. A build for development has none. */
const APP_ENV = "HRMK_APP";
/** Has the app start without a window (`AppDelegate.swift`). */
const IN_BACKGROUND = "--background";
const START_TIMEOUT = "30 seconds";

export type AppServer = HttpApiClient.ForApi<typeof CliApi>;

/** The server, and the scheme of the links that open the app. */
export interface Connection {
  readonly server: AppServer;
  readonly scheme: string;
}

class NotRunning extends Schema.TaggedError<NotRunning>()("NotRunning", {}) {}

/** hiramake for another app that runs `hrmk`, outside its threads and terminals. */
export class RunningApp extends Context.Service<
  RunningApp,
  {
    /** The server that runs now, for the app `caller`. Without one hiramake is started, and shows no window. */
    connect(caller: string): Effect.Effect<Connection, HrmkError>;
  }
>()("hiramake/cli/RunningApp") {
  /** `home` is the server's folder, if it is not the usual one. */
  static readonly layer = (home: string | undefined) =>
    Layer.effect(
      RunningApp,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const http = yield* HttpClient.HttpClient;
        const app = yield* Config.option(Config.String(APP_ENV)).pipe(Effect.orDie);
        const surroundings = yield* environment;
        const starting = yield* Semaphore.make(1);
        const file = join(home ?? join(homedir(), ".hiramake"), MCP_ACCESS_FILE);

        const makeServer = (url: string, token: string, caller?: string) =>
          HttpApiClient.make(CliApi, {
            transformClient: HttpClient.mapRequest(
              flow(
                HttpClientRequest.prependUrl(url),
                HttpClientRequest.bearerToken(token),
                caller === undefined
                  ? (request) => request
                  : HttpClientRequest.setHeader(APP_HEADER, encodeURIComponent(caller.toWellFormed())),
              ),
            ),
          }).pipe(Effect.provideService(HttpClient.HttpClient, http));

        /** Whether the agent of a thread runs this, if through another agent that it started. */
        const isInThread = yield* Effect.cached(
          Effect.gen(function* () {
            const { url, token } = surroundings;
            if (Option.isNone(url) || Option.isNone(token)) return false;
            const { thread } = yield* (yield* makeServer(url.value, token.value)).status();
            return thread !== null;
            // The thread is gone with its server.
          }).pipe(Effect.orElseSucceed(() => false)),
        );

        /** The file can be left over from a server that crashed, so the server has to answer too. */
        const find = Effect.fnUntraced(
          function* (caller: string) {
            const text = yield* fs.readFileString(file);
            const { url, token, scheme } = yield* Schema.decodeEffect(Schema.fromJsonString(McpAccessFile))(text);
            const server = yield* makeServer(url, token, caller);
            yield* server.listRepositories();
            return { server, scheme };
          },
          Effect.mapError(() => new NotRunning()),
        );

        const outputOf = (command: string, args: ReadonlyArray<string>) =>
          spawner.string(ChildProcess.make(command, args, { stdin: "ignore" }));

        /** Opening one that runs would bring up its window. */
        const isStarting = (path: string) =>
          outputOf("/bin/ps", ["-axo", "comm="]).pipe(
            Effect.map((output) => output.split("\n").includes(join(path, "Contents/MacOS/hiramake"))),
            Effect.orElseSucceed(() => false),
          );

        const start = Effect.fnUntraced(function* (caller: string) {
          if (Option.isNone(app)) {
            return yield* new HrmkError({ message: "hiramake is not running. Ask the user to open it" });
          }
          if (!(yield* isStarting(app.value))) {
            yield* outputOf("/usr/bin/open", ["-g", "-a", app.value, "--args", IN_BACKGROUND]).pipe(
              Effect.mapError(
                ({ message }) =>
                  new HrmkError({
                    message: `Failed to open hiramake. Ask the user to open it themselves. The reason: ${message}`,
                  }),
              ),
            );
          }
          return yield* find(caller).pipe(
            Effect.retry(Schedule.spaced("250 millis")),
            Effect.timeoutOrElse({
              duration: START_TIMEOUT,
              orElse: () =>
                Effect.fail(
                  new HrmkError({
                    message:
                      "hiramake did not start in time. Ask the user to check that it is running, and then try again",
                  }),
                ),
            }),
            Effect.catchTag("NotRunning", () =>
              Effect.fail(new HrmkError({ message: "hiramake is not running. Ask the user to open it" })),
            ),
          );
        });

        const connect = Effect.fn("RunningApp.connect")(function* (caller: string) {
          if (yield* isInThread) {
            return yield* new HrmkError({
              message:
                "You run inside a hiramake thread, where these tools don't work. Use the command `hrmk` instead, see `hrmk instructions`",
            });
          }
          return yield* find(caller).pipe(
            Effect.catchTag("NotRunning", () =>
              // Another call may have started it meanwhile.
              find(caller).pipe(
                Effect.catchTag("NotRunning", () => start(caller)),
                Semaphore.withPermits(starting, 1),
              ),
            ),
          );
        });

        return RunningApp.of({ connect });
      }),
    ).pipe(
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, withoutTimeout)),
    );
}
