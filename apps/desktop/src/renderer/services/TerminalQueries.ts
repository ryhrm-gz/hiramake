import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { TerminalInfo } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";

const isTerminalNotFound = (err: unknown): boolean =>
  typeof err === "object" && err !== null && "_tag" in err && err._tag === "TerminalNotFound";

export class WorktreeTerminals extends Query.Service<WorktreeTerminals>()("hiramake/desktop/WorktreeTerminals", {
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
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

export class CreateTerminal extends Command.Service<CreateTerminal>()("hiramake/desktop/CreateTerminal", {
  args: {
    cwd: Schema.String,
    cols: Schema.optional(Schema.Int),
    rows: Schema.optional(Schema.Int),
  },
  mode: "concurrent",
  success: TerminalInfo,
  error: CommandError,
  invalidates: ({ cwd }) => [WorktreeTerminals.entry({ path: cwd })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd, cols, rows }) =>
        client
          .createTerminal({
            payload: {
              cwd,
              ...(cols !== undefined ? { cols } : {}),
              ...(rows !== undefined ? { rows } : {}),
            },
          })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class CloseTerminal extends Command.Service<CloseTerminal>()("hiramake/desktop/CloseTerminal", {
  args: {
    terminalId: Schema.String,
    cwd: Schema.String,
  },
  mode: "concurrent",
  success: Schema.Struct({ terminalId: Schema.String }),
  error: CommandError,
  invalidates: ({ cwd }) => [WorktreeTerminals.entry({ path: cwd })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ terminalId }) =>
        client.closeTerminal({ params: { terminalId } }).pipe(
          Effect.catchIf(isTerminalNotFound, () => Effect.void),
          Effect.as({ terminalId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}
