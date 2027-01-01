import { tmpdir } from "node:os";
import { DateTime, Effect, Option, Schema } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import type { UsageWindow } from "@hiramake/protocol";
import { collectOutput, type CommandOutput } from "../host/collectOutput";
import { serverMessages } from "../host/ServerLanguage";
import { UsageReadFailed } from "./ProviderAdapter";

/** What each process of Grok gets: hiramake updates it when the user asks for that, and not in the middle of a turn. */
export const GROK_ENVIRONMENT = { GROK_DISABLE_AUTOUPDATER: "1" };

/** Runs `grok usage`, which starts no session and uses none of the plan. */
export const grokUsageCommand = (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"], command: string) =>
  collectOutput(
    spawner,
    ChildProcess.make(command, ["usage", "--json"], {
      // No repository, whose settings it would load.
      cwd: tmpdir(),
      env: GROK_ENVIRONMENT,
      extendEnv: true,
      stdin: "ignore",
    }),
  ).pipe(
    Effect.mapError(
      (err) => new UsageReadFailed({ message: serverMessages()("usage.grokExecFailed", { error: String(err) }) }),
    ),
  );

/** With any other status than `ok` there is no plan to speak of, as with an API key or a team's login. */
const GrokUsage = Schema.Struct({
  status: Schema.String,
  period: Schema.optional(Schema.NullOr(Schema.String)),
  usedPercent: Schema.optional(Schema.NullOr(Schema.Finite)),
  resetsAt: Schema.optional(Schema.NullOr(Schema.String)),
});
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(GrokUsage));

export const grokUsageWindows = Effect.fnUntraced(function* ({
  exitCode,
  stdout,
  stderr,
}: CommandOutput): Effect.fn.Return<ReadonlyArray<UsageWindow>, UsageReadFailed> {
  if (exitCode !== 0) {
    if (/not signed in/i.test(stderr)) return [];
    return yield* new UsageReadFailed({
      message: serverMessages()("usage.grokReadFailed", {
        detail: stderr.trim() || serverMessages()("usage.exitCode", { code: exitCode }),
      }),
    });
  }
  const { status, period, usedPercent, resetsAt } = yield* decode(stdout).pipe(
    Effect.mapError(() => new UsageReadFailed({ message: serverMessages()("usage.grokFormatChanged") })),
  );
  // A plan can also be by the month, for which hiramake has no window.
  if (status !== "ok" || period !== "weekly" || usedPercent == null) return [];
  return [
    {
      kind: "weekly",
      models: null,
      usedPercent: usedPercent >= 100 ? 100 : Math.min(99, Math.round(usedPercent)),
      resetsAt: Option.getOrNull(Option.map(DateTime.make(resetsAt ?? ""), DateTime.formatIso)),
    },
  ];
});
