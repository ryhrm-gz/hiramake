import { tmpdir } from "node:os";
import { DateTime, Effect, Option, Schema, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import type { UsageWindow, UsageWindowKind } from "@hiramake/protocol";
import { UsageReadFailed } from "./ProviderAdapter";

export interface UsageOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs `agy usage`, which starts no conversation and uses none of the quota. Only `agy` itself may talk to Google with
 * the user's account: Antigravity's terms forbid others to use its token.
 */
export const usageCommand = (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"], command: string) =>
  Effect.gen(function* () {
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, ["usage", "--json"], {
        // No project, whose settings and MCP servers it would load.
        cwd: tmpdir(),
        // It is asked every few minutes, and is not to update itself each time.
        env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
        extendEnv: true,
        stdin: "ignore",
      }),
    );
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    return { exitCode: Number(exitCode), stdout, stderr };
  }).pipe(
    Effect.scoped,
    Effect.mapError((err) => new UsageReadFailed({ message: `agy を実行できませんでした: ${String(err)}` })),
  );

/** What hiramake reads of the answer. */
const AntigravityUsage = Schema.Struct({
  status: Schema.Literal("SUCCESS"),
  command: Schema.Struct({
    data: Schema.Struct({
      groups: Schema.Array(
        Schema.Struct({
          name: Schema.optional(Schema.String),
          buckets: Schema.optional(
            Schema.Array(
              Schema.Struct({
                window: Schema.optional(Schema.String),
                remaining_fraction: Schema.optional(Schema.Finite),
                reset_time: Schema.optional(Schema.String),
              }),
            ),
          ),
        }),
      ),
    }),
  }),
});
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(AntigravityUsage));

const windowKinds: Readonly<Record<string, UsageWindowKind>> = { "5h": "fiveHour", weekly: "weekly" };

/** Someone who has not signed in, or whose plan has no quota, has no usage to see. */
const HAS_NO_QUOTA = /please sign in|no quota summary/i;

export const antigravityUsageWindows = Effect.fnUntraced(function* ({
  exitCode,
  stdout,
  stderr,
}: UsageOutput): Effect.fn.Return<ReadonlyArray<UsageWindow>, UsageReadFailed> {
  if (exitCode !== 0) {
    if (HAS_NO_QUOTA.test(stderr)) return [];
    return yield* new UsageReadFailed({
      message: /unexpected argument "usage"/.test(stderr)
        ? "使用量の表示には Antigravity CLI 1.5.22 以降が必要です。更新してください（agy update）"
        : `Antigravity の使用量を取得できませんでした: ${stderr.trim() || `exit code ${exitCode}`}`,
    });
  }
  const { command } = yield* decode(stdout).pipe(
    Effect.mapError(() => new UsageReadFailed({ message: "Antigravity の使用量の形式が変わったため、読み取れません" })),
  );
  return command.data.groups.flatMap(({ name, buckets }) =>
    (buckets ?? []).flatMap(({ window, remaining_fraction: remaining, reset_time }): ReadonlyArray<UsageWindow> => {
      const kind = windowKinds[window ?? ""];
      if (kind === undefined || remaining === undefined) return [];
      // For a span that has not started it names the time it would end, or none.
      const reset = remaining >= 1 ? Option.none() : DateTime.make(reset_time ?? "");
      return [
        {
          kind,
          models: name?.replace(/ models$/i, "") ?? null,
          usedPercent: remaining <= 0 ? 100 : Math.min(99, Math.round((1 - remaining) * 100)),
          resetsAt: Option.getOrNull(Option.map(reset, DateTime.formatIso)),
        },
      ];
    }),
  );
});
