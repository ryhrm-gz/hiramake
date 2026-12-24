import { Context, Effect, Schema, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

/** GitHub's CLI, which has the user's account. Tests name one of their own. */
export const GitHubCommand = Context.Reference<string>("hiramake/server/GitHubCommand", { defaultValue: () => "gh" });

export class GitHubReadFailed extends Schema.TaggedError<GitHubReadFailed>()("GitHubReadFailed", {
  message: Schema.String,
}) {}

/** How long GitHub may take to answer. */
const timeout = "20 seconds";

/** What hiramake reads of the answer. */
const PullRequests = Schema.Array(
  Schema.Struct({
    number: Schema.Int,
    headRefOid: Schema.String,
    commits: Schema.Array(Schema.Struct({ oid: Schema.String })),
  }),
);
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(PullRequests));

/**
 * The number of the merged pull request from `branch` that has `commit`, and with it all that led there, if there is
 * one. An earlier branch of the same name, or commits made since the merge, are thus not taken for merged. It goes by
 * the pull request's own commits, as a squash or a rebase leaves none of them in the base branch.
 */
export const findMergedPullRequest = Effect.fnUntraced(
  function* (
    spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
    input: { readonly cwd: string; readonly branch: string; readonly commit: string },
  ) {
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        yield* GitHubCommand,
        [
          "pr",
          "list",
          `--head=${input.branch}`,
          "--state=merged",
          // GitHub refuses to list the commits of many at once.
          "--limit=5",
          "--json=number,headRefOid,commits",
        ],
        {
          cwd: input.cwd,
          env: { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
          extendEnv: true,
          stdin: "ignore",
        },
      ),
    );
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    if (Number(exitCode) !== 0) {
      return yield* new GitHubReadFailed({ message: stderr.trim() || `exit code ${exitCode}` });
    }
    const pullRequests = yield* decode(stdout);
    return pullRequests.find(
      ({ headRefOid, commits }) => headRefOid === input.commit || commits.some(({ oid }) => oid === input.commit),
    )?.number;
  },
  Effect.scoped,
  Effect.timeout(timeout),
  Effect.mapError((err) => new GitHubReadFailed({ message: err.message })),
);
