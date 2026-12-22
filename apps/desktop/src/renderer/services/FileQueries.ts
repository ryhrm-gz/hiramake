import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { FileContent } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";

/** Every file of a worktree except ignored ones. */
export class WorktreeFileList extends Query.Service<WorktreeFileList>()("hiramake/desktop/WorktreeFileList", {
  args: { path: Schema.String },
  success: Schema.Array(Schema.String),
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.listFiles({ query: { path } }).pipe(
          Effect.map(({ files }) => files),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

export class WorktreeFileContent extends Query.Service<WorktreeFileContent>()("hiramake/desktop/WorktreeFileContent", {
  args: { path: Schema.String, file: Schema.String },
  success: FileContent,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, file }) =>
        client
          .readFile({ query: { path, file } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}
