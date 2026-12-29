import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { TerminalInfo } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { t } from "./AppLanguage";
import { CommandError, formatApiError, orCommandError } from "./Commands";

export class WorktreeTerminals extends Query.Service<WorktreeTerminals>()("hiramake/web/WorktreeTerminals", {
  args: { path: Schema.String },
  success: Schema.Array(TerminalInfo),
  error: CommandError,
  staleTime: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.listTerminals({ query: { cwd: path } }).pipe(
          Effect.map((res) => res.terminals),
          orCommandError,
        );
    }),
  );
}

/** Starts the terminal, unless it already runs. */
export class OpenTerminal extends Command.Service<OpenTerminal>()("hiramake/web/OpenTerminal", {
  args: { terminalId: Schema.String, cwd: Schema.String },
  mode: "concurrent",
  success: TerminalInfo,
  error: CommandError,
  invalidates: ({ cwd }) => [WorktreeTerminals.entry({ path: cwd })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ terminalId, cwd }) =>
        client.openTerminal({ params: { terminalId }, payload: { cwd } }).pipe(orCommandError);
    }),
  );
}

/** Starts one of the repository's run commands in the folder, unless it already runs there. */
export class StartRun extends Command.Service<StartRun>()("hiramake/web/StartRun", {
  args: { cwd: Schema.String, runId: Schema.String },
  group: ["cwd", "runId"],
  mode: "concurrent",
  success: TerminalInfo,
  error: CommandError,
  invalidates: ({ cwd }) => [WorktreeTerminals.entry({ path: cwd })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd, runId }) =>
        client.startRun({ payload: { cwd, runId } }).pipe(
          Effect.mapError(
            (err) =>
              new CommandError({
                message:
                  err._tag === "TerminalCreationFailed"
                    ? t()("run.startFailed", { message: err.message })
                    : formatApiError(err),
              }),
          ),
        );
    }),
  );
}

/** Ends the run, and keeps its output. */
export class StopRun extends Command.Service<StopRun>()("hiramake/web/StopRun", {
  args: { terminalId: Schema.String, cwd: Schema.String },
  mode: "concurrent",
  error: CommandError,
  invalidates: ({ cwd }) => [WorktreeTerminals.entry({ path: cwd })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ terminalId }) =>
        client.stopTerminal({ params: { terminalId } }).pipe(
          Effect.catchTag("TerminalNotFound", () => Effect.void),
          orCommandError,
        );
    }),
  );
}

export class CloseTerminal extends Command.Service<CloseTerminal>()("hiramake/web/CloseTerminal", {
  args: {
    terminalId: Schema.String,
    cwd: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
  invalidates: ({ cwd }) => [WorktreeTerminals.entry({ path: cwd })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ terminalId }) =>
        client.closeTerminal({ params: { terminalId } }).pipe(
          Effect.catchTag("TerminalNotFound", () => Effect.void),
          orCommandError,
        );
    }),
  );
}
