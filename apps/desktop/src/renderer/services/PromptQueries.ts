import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { FileEntry, ProviderKind, ProviderSkill } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";

/** The files and folders of a worktree that match what is typed after `@`. */
export class WorktreeFiles extends Query.Service<WorktreeFiles>()("hiramake/desktop/WorktreeFiles", {
  args: { path: Schema.String, query: Schema.String },
  success: Schema.Array(FileEntry),
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, query }) =>
        client.searchFiles({ query: { path, query } }).pipe(
          Effect.map(({ entries }) => entries),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

/** The skills an agent offers in a folder. Each fetch starts an agent process, so it stays fresh for a while. */
export class ProviderSkills extends Query.Service<ProviderSkills>()("hiramake/desktop/ProviderSkills", {
  args: { provider: ProviderKind, cwd: Schema.String },
  success: Schema.Array(ProviderSkill),
  error: CommandError,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ provider, cwd }) =>
        client.listProviderSkills({ params: { provider }, query: { cwd } }).pipe(
          Effect.map(({ skills }) => skills),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}
