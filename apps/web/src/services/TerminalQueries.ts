import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { TerminalInfo } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";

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
