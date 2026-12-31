import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { FileContent } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";

/** Every file of a worktree except ignored ones other than `.env` and `.dev.vars`. */
export class WorktreeFileList extends Query.Service<WorktreeFileList>()("hiramake/web/WorktreeFileList", {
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
          Effect.tapErrorTag(["WorktreeNotFound", "NotAGitRepository"], () => Query.clearSuccess),
          Effect.map(({ files }) => files),
          orCommandError,
        );
    }),
  );
}

export class WorktreeFileContent extends Query.Service<WorktreeFileContent>()("hiramake/web/WorktreeFileContent", {
  args: { path: Schema.String, file: Schema.String },
  success: FileContent,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, file }) =>
        client.readFile({ query: { path, file } }).pipe(
          Effect.tapErrorTag(
            ["FileNotFound", "WorktreeNotFound", "NotAGitRepository", "InvalidGitFilePath"],
            () => Query.clearSuccess,
          ),
          orCommandError,
        );
    }),
  );
}
