import { Effect, Schema, Semaphore } from "effect";
import { Query } from "effect/ui";
import { FileContent, FileEntry, FileList } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";
import { ServerConnection, signedUrl } from "./ServerConnection";

/** Every file of a worktree, and what git leaves out of them. */
export class WorktreeFileList extends Query.Service<WorktreeFileList>()("hiramake/web/WorktreeFileList", {
  args: { path: Schema.String },
  success: FileList,
  error: CommandError,
  staleTime: "3 seconds",
  idleTimeToLive: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.listFiles({ query: { path } }).pipe(
          Effect.tapErrorTag(["WorktreeNotFound", "NotAGitRepository"], () => Query.clearSuccess),
          orCommandError,
        );
    }),
  );
}

/** What is right in a folder that git leaves out, of which the list of files only has the name. */
export class WorktreeFolder extends Query.Service<WorktreeFolder>()("hiramake/web/WorktreeFolder", {
  args: { path: Schema.String, folder: Schema.String },
  success: Schema.Array(FileEntry),
  error: CommandError,
  staleTime: "3 seconds",
  idleTimeToLive: "30 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, folder }) =>
        client.listFolder({ query: { path, folder } }).pipe(
          Effect.tapErrorTag(
            ["FileNotFound", "WorktreeNotFound", "NotAGitRepository", "InvalidGitFilePath"],
            () => Query.clearSuccess,
          ),
          Effect.map(({ entries }) => entries),
          orCommandError,
        );
    }),
  );
}

/** Caps concurrent file reads so Markdown previews with many local images never exhaust WebKit's connection limit. */
const MAX_CONCURRENT_FILE_READS = 3;

export class WorktreeFileContent extends Query.Service<WorktreeFileContent>()("hiramake/web/WorktreeFileContent", {
  args: { path: Schema.String, file: Schema.String },
  success: FileContent,
  error: CommandError,
  staleTime: "3 seconds",
  idleTimeToLive: "15 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const reads = yield* Semaphore.make(MAX_CONCURRENT_FILE_READS);
      return ({ path, file }) =>
        reads.withPermit(
          client.readFile({ query: { path, file } }).pipe(
            Effect.tapErrorTag(
              ["FileNotFound", "WorktreeNotFound", "NotAGitRepository", "InvalidGitFilePath"],
              () => Query.clearSuccess,
            ),
            orCommandError,
          ),
        );
    }),
  );
}

/** Signed HTTP URL for a raw raster image inside a worktree, avoiding multi-MB base64 strings in JS heap. */
export class WorktreeFileImageUrl extends Query.Service<WorktreeFileImageUrl>()("hiramake/web/WorktreeFileImageUrl", {
  args: { path: Schema.String, file: Schema.String, version: Schema.optional(Schema.String) },
  success: Schema.String,
  staleTime: "12 hours",
  idleTimeToLive: "12 hours",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const connection = yield* ServerConnection;
      return ({ path, file, version }) =>
        signedUrl(
          connection,
          `/git/file-raw?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}${version === undefined ? "" : `&v=${encodeURIComponent(version)}`}`,
          "24 hours",
        );
    }),
  );
}
