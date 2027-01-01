import { tmpdir } from "node:os";
import { stripVTControlCharacters } from "node:util";
import { Clock, Context, Effect, Fiber, Layer, Schema, Stream } from "effect";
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
import { GROK_ENVIRONMENT } from "./grokUsage";
import { CLI_NAMES, findInstalled, readVersion } from "./installed";

/** The first start after an update can be slow, as macOS checks the new file. */
const VERSION_TIMEOUT_MS = 30_000;
/** Checking the latest release should never hold up opening settings or the toolbar. */
const LATEST_TIMEOUT_MS = 5_000;
const LATEST_TTL_MS = 30 * 60 * 1_000;
const LATEST_FAILURE_TTL_MS = 5 * 60 * 1_000;
/** It may download some hundred MB. */
const UPDATE_TIMEOUT = "10 minutes";
/** How long to read on once the command has ended: a process it left in the background can hold the output open. */
const OUTPUT_GRACE = "1 second";
const SHOWN_LINES = 5;

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;
const CLAUDE_LATEST_URL = "https://downloads.claude.ai/claude-code-releases/latest";
const ANTIGRAVITY_MANIFEST_BASE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";

const ANTIGRAVITY_PLATFORM = process.arch === "arm64" ? "darwin_arm64" : "darwin_amd64";

const decodeAntigravityManifest = Schema.decodeUnknownSync(Schema.Struct({ version: Schema.String }));
const decodeGrokRelease = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ latestVersion: Schema.String })),
);

const parseVersion = (raw: string): string | null => {
  const trimmed = raw.trim();
  return SEMVER_PATTERN.test(trimmed) ? trimmed : null;
};

/**
 * Queries the CLI's public release endpoint for the latest available version, returning null on any failure. Grok's
 * depends on the channel that the user has chosen, so there the command at `executable` is asked.
 */
export const fetchLatestRelease = (provider: ProviderKind, executable: string): Effect.Effect<string | null> =>
  Effect.tryPromise(async () => {
    const signal = AbortSignal.timeout(LATEST_TIMEOUT_MS);
    if (provider === "grok") {
      const proc = Bun.spawn([executable, "update", "--check", "--json"], {
        cwd: tmpdir(),
        env: { ...process.env, ...GROK_ENVIRONMENT },
        stdin: "ignore",
        stderr: "ignore",
        signal,
        killSignal: "SIGKILL",
      });
      return parseVersion(decodeGrokRelease(await new Response(proc.stdout).text()).latestVersion);
    }
    if (provider === "claude") {
      const response = await fetch(CLAUDE_LATEST_URL, { signal });
      if (!response.ok) return null;
      return parseVersion(await response.text());
    }
    const response = await fetch(`${ANTIGRAVITY_MANIFEST_BASE}/${ANTIGRAVITY_PLATFORM}.json`, { signal });
    if (!response.ok) return null;
    return parseVersion(decodeAntigravityManifest(await response.json()).version);
  }).pipe(Effect.orElseSucceed(() => null));

/** The last lines of `output` as a terminal would show them, where a progress bar writes over itself. */
export const lastLines = (output: string): string =>
  stripVTControlCharacters(output)
    .split("\n")
    .map((line) => line.trimEnd().split("\r").at(-1)?.trim() ?? "")
    .filter((line) => line !== "")
    .slice(-SHOWN_LINES)
    .join("\n");

export interface AgentCliServiceOptions {
  readonly fetchLatest?: (provider: ProviderKind, executable: string) => Effect.Effect<string | null>;
}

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
  static readonly layer = (commands: Readonly<Record<ProviderKind, string>>, options: AgentCliServiceOptions = {}) =>
    Layer.effect(
      AgentCliService,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const scope = yield* Effect.scope;
        const updating = new Set<ProviderKind>();
        const latestCache = new Map<ProviderKind, { readonly version: string | null; readonly expiresAt: number }>();
        const fetchLatest = options.fetchLatest ?? fetchLatestRelease;

        const find = (provider: ProviderKind) => findInstalled(provider, commands[provider]);

        const latestOf = Effect.fnUntraced(function* (provider: ProviderKind, executable: string) {
          const now = yield* Clock.currentTimeMillis;
          const cached = latestCache.get(provider);
          if (cached !== undefined && now < cached.expiresAt) return cached.version;
          const version = yield* fetchLatest(provider, executable);
          latestCache.set(provider, {
            version,
            expiresAt: now + (version !== null ? LATEST_TTL_MS : LATEST_FAILURE_TTL_MS),
          });
          return version;
        });

        const read = (provider: ProviderKind): Effect.Effect<AgentCli> =>
          find(provider).pipe(
            Effect.flatMap((executable) =>
              Effect.map(readVersion(executable, VERSION_TIMEOUT_MS), (version) => ({ executable, version })),
            ),
            Effect.flatMap(({ executable, version }) => {
              if (version === undefined) {
                return Effect.succeed<AgentCli>({
                  provider,
                  version: null,
                  availableUpdate: null,
                  error: serverMessages()("cli.versionUnknown"),
                });
              }
              return latestOf(provider, executable).pipe(
                Effect.map((latest): AgentCli => ({
                  provider,
                  version,
                  availableUpdate: latest !== null && Bun.semver.order(version, latest) < 0 ? latest : null,
                  error: null,
                })),
              );
            }),
            Effect.catch(({ message }) =>
              Effect.succeed<AgentCli>({ provider, version: null, availableUpdate: null, error: message }),
            ),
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
