import { tmpdir } from "node:os";
import { stripVTControlCharacters } from "node:util";
import { Context, Effect, Fiber, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  type AgentCli,
  type AgentCliUpdate,
  AgentCliUpdateFailed,
  type ProviderKind,
  ProviderKinds,
  type ProviderUnavailable,
} from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";
import { CLI_NAMES, findInstalled, readVersion } from "./installed";

/** The first start after an update can be slow, as macOS checks the new file. */
const VERSION_TIMEOUT_MS = 30_000;
/** It may download some hundred MB. */
const UPDATE_TIMEOUT = "10 minutes";
/** How long to read on once the command has ended: a process it left in the background can hold the output open. */
const OUTPUT_GRACE = "1 second";
const SHOWN_LINES = 5;

/** The last lines of `output` as a terminal would show them, where a progress bar writes over itself. */
export const lastLines = (output: string): string =>
  stripVTControlCharacters(output)
    .split("\n")
    .map((line) => line.trimEnd().split("\r").at(-1)?.trim() ?? "")
    .filter((line) => line !== "")
    .slice(-SHOWN_LINES)
    .join("\n");

/** The versions of the agents' commands that the user installed, and their updates. */
export class AgentCliService extends Context.Service<
  AgentCliService,
  {
    readonly list: Effect.Effect<ReadonlyArray<AgentCli>>;
    /**
     * Runs the command's own update, which knows how it was installed. It goes on if the caller is interrupted. A
     * session that runs keeps the version it was started with.
     */
    update(provider: ProviderKind): Effect.Effect<AgentCliUpdate, ProviderUnavailable | AgentCliUpdateFailed>;
  }
>()("hiramake/server/providers/AgentCliService") {
  /** `commands` are the names of the commands, or their paths. */
  static readonly layer = (commands: Readonly<Record<ProviderKind, string>>) =>
    Layer.effect(
      AgentCliService,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const scope = yield* Effect.scope;
        const updating = new Set<ProviderKind>();

        const find = (provider: ProviderKind) => findInstalled(provider, commands[provider]);

        const read = (provider: ProviderKind): Effect.Effect<AgentCli> =>
          find(provider).pipe(
            Effect.flatMap((executable) => readVersion(executable, VERSION_TIMEOUT_MS)),
            Effect.match({
              onSuccess: (version) => ({
                provider,
                version: version ?? null,
                error: version === undefined ? serverMessages()("cli.versionUnknown") : null,
              }),
              onFailure: ({ message }) => ({ provider, version: null, error: message }),
            }),
          );

        const run = Effect.fnUntraced(function* (executable: string) {
          const handle = yield* spawner.spawn(
            ChildProcess.make(executable, ["update"], {
              // No repository, whose settings it would load.
              cwd: tmpdir(),
              stdin: "ignore",
              forceKillAfter: "5 seconds",
            }),
          );
          let output = "";
          const reading = yield* handle.all.pipe(
            Stream.decodeText,
            Stream.runForEach((chunk) => Effect.sync(() => (output += chunk))),
            Effect.ignore,
            Effect.forkScoped,
          );
          const exitCode = Number(yield* handle.exitCode);
          yield* Fiber.join(reading).pipe(Effect.timeoutOption(OUTPUT_GRACE));
          return { exitCode, output: lastLines(output) };
        }, Effect.scoped);

        const updateNow = Effect.fnUntraced(function* (provider: ProviderKind) {
          const failed = (message: string) => new AgentCliUpdateFailed({ provider, message });
          const executable = yield* find(provider);
          const { version: from } = yield* read(provider);
          const { exitCode, output } = yield* run(executable).pipe(
            Effect.mapError((err) =>
              failed(serverMessages()("cli.execFailed", { name: CLI_NAMES[provider], message: err.message })),
            ),
            Effect.timeoutOrElse({
              duration: UPDATE_TIMEOUT,
              orElse: () => Effect.fail(failed(serverMessages()("cli.updateTimedOut"))),
            }),
          );
          if (exitCode !== 0) {
            return yield* failed(output || serverMessages()("cli.updateFailed", { code: exitCode }));
          }
          return { from, cli: yield* read(provider), output };
        });

        const update = Effect.fn("AgentCliService.update")((provider: ProviderKind) =>
          Effect.suspend((): Effect.Effect<AgentCliUpdate, ProviderUnavailable | AgentCliUpdateFailed> => {
            if (updating.has(provider)) {
              return Effect.fail(
                new AgentCliUpdateFailed({ provider, message: serverMessages()("cli.updateInProgress") }),
              );
            }
            updating.add(provider);
            return updateNow(provider).pipe(
              Effect.ensuring(Effect.sync(() => updating.delete(provider))),
              Effect.forkIn(scope, { startImmediately: true }),
              Effect.flatMap(Fiber.join),
            );
          }),
        );

        return AgentCliService.of({
          list: Effect.forEach(ProviderKinds, read, { concurrency: "unbounded" }),
          update,
        });
      }),
    );
}
