import {
  Cache,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Request,
  RequestResolver,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  type MergeMethod,
  type PullRequest,
  type PullRequestCheck,
  type PullRequestMergeState,
  PullRequestProblem,
  type PullRequestReview,
} from "@hiramake/protocol";
import { type CommandOutput, collectOutput } from "../host/collectOutput";
import { serverMessages } from "../host/ServerLanguage";
import { plain } from "../providers/notifications";
import { Git } from "./Git";

/** GitHub's CLI, which has the user's account. Tests name one of their own. */
export const GitHubCommand = Context.Reference<string>("hiramake/server/GitHubCommand", { defaultValue: () => "gh" });

export class GitHubError extends Schema.TaggedError<GitHubError>()("GitHubError", {
  problem: PullRequestProblem,
  message: Schema.String,
  /** When GitHub is to be asked again, if it is `rateLimited` and that is known. */
  retryAt: Schema.optional(Schema.Number),
}) {}

/** A pull request without what only the worktree tells. */
export type RemotePullRequest = Omit<PullRequest, "localOid" | "ofWorktree"> & {
  /** Its own commits, of which GitHub lists the first hundred, and the last. */
  readonly commits: ReadonlySet<string>;
};

/** How long GitHub may take to answer. */
const TIMEOUT = "20 seconds";
/** How many `gh` run at once. */
const MAX_RUNS = 4;
/** How many branches are asked for at once. GitHub takes the longer the more there are, about 3 seconds for ten. */
const BATCH_SIZE = 10;
/** How long a read waits for others to go along with. Before it, git is asked for the branch and the remotes. */
const BATCH_DELAY = "100 millis";
/** What is left of the hourly limit, as a part of it, for the user and for their agents, who use the same account. */
const RESERVE = 0.1;
/** For how long GitHub is left alone if it refuses without saying for how long. Twice as long each time. */
const COOLDOWN_MILLIS = 60_000;
const MAX_COOLDOWN_MILLIS = 15 * 60_000;
/** `gh` exits with it when the user is not logged in. */
const LOGGED_OUT_EXIT_CODE = 4;

const RATE_LIMITED = /rate limit/i;

const problemOf = (exitCode: number, stderr: string): PullRequestProblem =>
  exitCode === LOGGED_OUT_EXIT_CODE || /HTTP 401/.test(stderr)
    ? "loggedOut"
    : /no git remotes found|none of the git remotes/.test(stderr)
      ? "noRemote"
      : RATE_LIMITED.test(stderr)
        ? "rateLimited"
        : "unreachable";

const nodes = <S extends Schema.Constraint>(item: S) => Schema.Struct({ nodes: Schema.Array(item) });

const CheckRun = Schema.Struct({
  __typename: Schema.Literal("CheckRun"),
  name: Schema.String,
  status: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  completedAt: Schema.NullOr(Schema.String),
  detailsUrl: Schema.NullOr(Schema.String),
  checkSuite: Schema.NullOr(
    Schema.Struct({
      workflowRun: Schema.NullOr(Schema.Struct({ workflow: Schema.Struct({ name: Schema.String }) })),
    }),
  ),
});
const StatusContext = Schema.Struct({
  __typename: Schema.Literal("StatusContext"),
  context: Schema.String,
  state: Schema.String,
  targetUrl: Schema.NullOr(Schema.String),
});

type ListedCheck = typeof CheckRun.Type | typeof StatusContext.Type;

const ListedPullRequest = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["OPEN", "MERGED"]),
  mergedAt: Schema.NullOr(Schema.String),
  isDraft: Schema.Boolean,
  headRefName: Schema.String,
  baseRefName: Schema.String,
  headRefOid: Schema.String,
  additions: Schema.Int,
  deletions: Schema.Int,
  changedFiles: Schema.Int,
  commits: nodes(Schema.Struct({ commit: Schema.Struct({ oid: Schema.String }) })),
  statusCheckRollup: Schema.NullOr(Schema.Struct({ contexts: nodes(Schema.Union([CheckRun, StatusContext])) })),
  reviewDecision: Schema.NullOr(Schema.String),
  latestReviews: Schema.NullOr(
    nodes(
      Schema.Struct({
        author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
        body: Schema.String,
        state: Schema.String,
      }),
    ),
  ),
  mergeable: Schema.String,
  mergeStateStatus: Schema.String,
  autoMergeRequest: Schema.NullOr(Schema.Struct({})),
});

/** What GitHub has of one branch: how its repository lets a pull request be merged, and the pull requests from it. */
const BranchAnswer = Schema.Struct({
  mergeCommitAllowed: Schema.Boolean,
  squashMergeAllowed: Schema.Boolean,
  rebaseMergeAllowed: Schema.Boolean,
  autoMergeAllowed: Schema.Boolean,
  viewerDefaultMergeMethod: Schema.String,
  pullRequests: nodes(ListedPullRequest),
});
const decodeBranch = Schema.decodeUnknownEffect(BranchAnswer);

/** The answer for each branch is under its alias. One may fail without the others, and is then null. */
const Answer = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
    errors: Schema.optional(
      Schema.Array(
        Schema.Struct({
          message: Schema.String,
          path: Schema.optional(Schema.NullOr(Schema.Array(Schema.Union([Schema.String, Schema.Number])))),
        }),
      ),
    ),
  }),
);
const decodeAnswer = Schema.decodeUnknownEffect(Answer);

const PULL_REQUEST_FRAGMENT = `fragment Listed on PullRequest {
  number title url state mergedAt isDraft headRefName baseRefName headRefOid additions deletions changedFiles
  reviewDecision mergeable mergeStateStatus autoMergeRequest { enabledAt }
  commits(first: 100) { nodes { commit { oid } } }
  latestReviews(first: 100) { nodes { author { login } body state } }
  statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun {
      name status conclusion startedAt completedAt detailsUrl checkSuite { workflowRun { workflow { name } } }
    }
    ... on StatusContext { context state targetUrl }
  } } }
}`;

interface Repository {
  readonly host: string;
  readonly owner: string;
  readonly name: string;
}

/** The pull requests from a branch. Those asked for at about the same time go to GitHub as one query. */
class FindPullRequests extends Request.Class<
  Repository & { readonly branch: string },
  ReadonlyArray<RemotePullRequest>,
  GitHubError
> {}

const aliasOf = (index: number) => `b${index}`;

/** The body of the one GraphQL request for all `branches`. GitHub counts it as one or two of the 5,000 of an hour. */
const queryFor = (branches: ReadonlyArray<Pick<FindPullRequests, "owner" | "name" | "branch">>): string => {
  const variables = Object.fromEntries(
    branches.flatMap(({ owner, name, branch }, i) =>
      Object.entries({ owner, name, branch }).map(([key, value]) => [`${aliasOf(i)}_${key}`, value]),
    ),
  );
  const declared = Object.keys(variables).map((name) => `$${name}: String!`);
  const selected = branches.map((_, i) => {
    const alias = aliasOf(i);
    return `${alias}: repository(owner: $${alias}_owner, name: $${alias}_name) {
      mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed viewerDefaultMergeMethod
      pullRequests(
        headRefName: $${alias}_branch, states: [OPEN, MERGED], first: 5, orderBy: { field: CREATED_AT, direction: DESC }
      ) { nodes { ...Listed } } }`;
  });
  return JSON.stringify({
    query: `query(${declared.join(", ")}) { ${selected.join("\n")} }\n${PULL_REQUEST_FRAGMENT}`,
    variables,
  });
};

/** What `gh api --include` prints: the lines of the head, an empty one, and the body. */
const splitResponse = (stdout: string): { readonly headers: ReadonlyMap<string, string>; readonly body: string } => {
  const [head = "", body = ""] = stdout.split(/\r?\n\r?\n([\s\S]*)/);
  const headers = head.split(/\r?\n/).flatMap((line) => {
    const [, name, value] = /^([^:\s]+):\s*(.*)$/.exec(line) ?? [];
    return name === undefined || value === undefined ? [] : [[name.toLowerCase(), value] as const];
  });
  return { headers: new Map(headers), body };
};

type MergeSettings = Pick<PullRequest, "mergeMethods" | "canAutoMerge">;

/** The user's last method comes first. */
const mergeSettingsOf = (repository: typeof BranchAnswer.Type): MergeSettings => {
  const last = repository.viewerDefaultMergeMethod.toLowerCase();
  const allowed: ReadonlyArray<MergeMethod> = [
    ...(repository.squashMergeAllowed ? ["squash" as const] : []),
    ...(repository.mergeCommitAllowed ? ["merge" as const] : []),
    ...(repository.rebaseMergeAllowed ? ["rebase" as const] : []),
  ];
  return {
    mergeMethods: [...allowed.filter((method) => method === last), ...allowed.filter((method) => method !== last)],
    canAutoMerge: repository.autoMergeAllowed,
  };
};

const secondsBetween = (from: string | null, to: string | null): number | null => {
  if (from === null || to === null) return null;
  const seconds = Math.round((Date.parse(to) - Date.parse(from)) / 1000);
  // Those that were skipped may end before they start.
  return seconds >= 0 ? seconds : null;
};

const checkStatusOf = (check: typeof CheckRun.Type): PullRequestCheck["status"] => {
  if (check.status !== "COMPLETED") return "pending";
  switch (check.conclusion) {
    case "SUCCESS":
      return "passed";
    case "SKIPPED":
    case "NEUTRAL":
      return "skipped";
    default:
      return "failed";
  }
};

const contextStatusOf = (state: string): PullRequestCheck["status"] => {
  switch (state) {
    case "SUCCESS":
      return "passed";
    case "PENDING":
    case "EXPECTED":
      return "pending";
    default:
      return "failed";
  }
};

/** Another service may name any address, and the page makes a link of it. */
const webUrl = (url: string | null): string | null => (url !== null && /^https?:\/\//i.test(url) ? url : null);

const workflowOf = ({ checkSuite }: typeof CheckRun.Type): string | null =>
  checkSuite?.workflowRun?.workflow.name || null;

const checkOf = (check: ListedCheck): PullRequestCheck => {
  if (check.__typename === "StatusContext") {
    const status = contextStatusOf(check.state);
    return { name: check.context, workflow: null, status, url: webUrl(check.targetUrl), seconds: null };
  }
  const status = checkStatusOf(check);
  return {
    name: check.name,
    workflow: workflowOf(check),
    status,
    url: webUrl(check.detailsUrl),
    seconds: status === "passed" || status === "failed" ? secondsBetween(check.startedAt, check.completedAt) : null,
  };
};

/** One that is still to start has no time yet, and comes after all that have. */
const startOf = (check: typeof CheckRun.Type): number =>
  check.status === "COMPLETED" && check.startedAt !== null ? Date.parse(check.startedAt) : Number.POSITIVE_INFINITY;

/** A workflow may run anew for the same commit, as when the title changes. GitHub lists all of its runs. */
const lastRuns = (checks: ReadonlyArray<ListedCheck>): ReadonlyArray<ListedCheck> => {
  const last = new Map<string, ListedCheck>();
  for (const check of checks) {
    const key = JSON.stringify(check.__typename === "CheckRun" ? [workflowOf(check), check.name] : [check.context]);
    const other = last.get(key);
    const isOlder =
      check.__typename === "CheckRun" && other?.__typename === "CheckRun" && startOf(check) < startOf(other);
    if (!isOlder) last.set(key, check);
  }
  return [...last.values()];
};

const VERDICTS: Readonly<Record<string, PullRequestReview["verdict"]>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changesRequested",
  COMMENTED: "commented",
};

/** Bots write HTML into their reviews. */
const withoutHtml = (text: string): string => text.replace(/<!--[\s\S]*?-->|<[^>]+>/g, " ");

const reviewsOf = ({ latestReviews }: typeof ListedPullRequest.Type): ReadonlyArray<PullRequestReview> =>
  (latestReviews?.nodes ?? []).flatMap(({ author, body, state }) => {
    const verdict = VERDICTS[state];
    // One that was dismissed, or is still being written.
    if (verdict === undefined) return [];
    return [{ author: author?.login || "ghost", verdict, text: plain(withoutHtml(body)) }];
  });

/** GitHub decides on reviews only where the base branch requires some. Elsewhere they count all the same. */
const decisionOf = (decision: string | null, reviews: ReadonlyArray<PullRequestReview>): PullRequest["review"] => {
  const has = (verdict: PullRequestReview["verdict"]) => reviews.some((review) => review.verdict === verdict);
  switch (decision) {
    case "APPROVED":
      return "approved";
    case "CHANGES_REQUESTED":
      return "changesRequested";
    case "REVIEW_REQUIRED":
      return "required";
    default:
      return has("changesRequested") ? "changesRequested" : has("approved") ? "approved" : null;
  }
};

const mergeStateOf = ({ mergeable, mergeStateStatus }: typeof ListedPullRequest.Type): PullRequestMergeState => {
  if (mergeable === "CONFLICTING") return "conflicts";
  switch (mergeStateStatus) {
    case "CLEAN":
    case "UNSTABLE": // Only checks that are not required have failed, or still run.
    case "HAS_HOOKS":
      return "ready";
    case "DIRTY":
      return "conflicts";
    case "BEHIND":
      return "behind";
    case "BLOCKED":
    case "DRAFT":
      return "blocked";
    default:
      return "unknown";
  }
};

const toPullRequest = (listed: typeof ListedPullRequest.Type, settings: MergeSettings): RemotePullRequest => {
  const reviews = reviewsOf(listed);
  return {
    number: listed.number,
    title: listed.title.toWellFormed(),
    url: listed.url,
    state: listed.state === "MERGED" ? "merged" : "open",
    mergedAt: listed.mergedAt,
    isDraft: listed.isDraft,
    branch: listed.headRefName,
    baseBranch: listed.baseRefName,
    headOid: listed.headRefOid,
    additions: listed.additions,
    deletions: listed.deletions,
    changedFiles: listed.changedFiles,
    checks: lastRuns(listed.statusCheckRollup?.contexts.nodes ?? []).map(checkOf),
    review: decisionOf(listed.reviewDecision, reviews),
    reviews,
    mergeState: mergeStateOf(listed),
    autoMerge: listed.autoMergeRequest !== null,
    ...settings,
    commits: new Set([listed.headRefOid, ...listed.commits.nodes.map(({ commit }) => commit.oid)]),
  };
};

/** The host and the repository of a page on GitHub. */
const repositoryOf = (url: string): Repository => {
  const { host, pathname } = new URL(url);
  const [, owner = "", name = ""] = pathname.split("/");
  return { host, owner, name };
};

/** Only an open one can still be merged. */
const pullRequestsOf = (answer: typeof BranchAnswer.Type): ReadonlyArray<RemotePullRequest> =>
  answer.pullRequests.nodes.map((listed) =>
    toPullRequest(
      listed,
      listed.state === "OPEN" ? mergeSettingsOf(answer) : { mergeMethods: [], canAutoMerge: false },
    ),
  );

const decodeRepository = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ url: Schema.String })));

/** What GitHub has of a repository's pull requests, and does with them, by the user's `gh`. */
export class GitHub extends Context.Service<
  GitHub,
  {
    /**
     * The pull requests from branches of this name, also of forks, that are open or merged, the newest first. Those
     * asked for at about the same time are one query. One in the `background` is refused as `rateLimited` once little
     * is left of what the user's account may ask for in an hour.
     */
    pullRequests(input: {
      readonly cwd: string;
      readonly branch: string;
      readonly background: boolean;
    }): Effect.Effect<ReadonlyArray<RemotePullRequest>, GitHubError>;
    /** Refuses if the pull request's last commit is another than `headOid`. `auto` leaves it to GitHub until it can be. */
    merge(input: {
      readonly cwd: string;
      readonly url: string;
      readonly headOid: string;
      readonly method: MergeMethod;
      readonly auto: boolean;
    }): Effect.Effect<void, GitHubError>;
    cancelAutoMerge(cwd: string, url: string): Effect.Effect<void, GitHubError>;
    markReady(cwd: string, url: string): Effect.Effect<void, GitHubError>;
    /** Runs what has failed in a run of GitHub Actions again. `url` is the pull request's. */
    rerunFailed(cwd: string, url: string, run: string): Effect.Effect<void, GitHubError>;
  }
>()("hiramake/server/GitHub") {
  static readonly layer = Layer.effect(
    GitHub,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const gh = yield* GitHubCommand;
      const git = yield* Git;
      const semaphore = yield* Semaphore.make(MAX_RUNS);

      /** Until when each host is not to be asked in the background, and how often in a row it has refused. */
      const pauses = new Map<string, { readonly until: number; readonly refusals: number }>();

      /** A non-zero exit is a result, not a failure. */
      const collect = Effect.fn("GitHub.collect")(
        function* (args: ReadonlyArray<string>, { cwd, input }: { readonly cwd?: string; readonly input?: string }) {
          if (Bun.which(gh) === null) {
            return yield* new GitHubError({
              problem: "notInstalled",
              message: serverMessages()("github.notInstalled", { gh }),
            });
          }
          return yield* collectOutput(
            spawner,
            ChildProcess.make(gh, [...args], {
              ...(cwd === undefined ? {} : { cwd }),
              env: { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" },
              extendEnv: true,
              stdin: input === undefined ? "ignore" : Stream.make(new TextEncoder().encode(input)),
            }),
          ).pipe(Effect.timeout(TIMEOUT));
        },
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(new GitHubError({ problem: "unreachable", message: serverMessages()("github.unreachable") })),
        ),
        Effect.catchTag("PlatformError", ({ message }) =>
          Effect.fail(new GitHubError({ problem: "unreachable", message })),
        ),
        Semaphore.withPermits(semaphore, 1),
      );

      const failureOf = (args: ReadonlyArray<string>, { exitCode, stderr }: CommandOutput) =>
        new GitHubError({
          problem: problemOf(exitCode, stderr),
          message: stderr.trim() || `gh ${args[0]} ${args[1]}: exit code ${exitCode}`,
        });

      const run = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
        const output = yield* collect(args, { cwd });
        if (output.exitCode !== 0) return yield* failureOf(args, output);
        return output.stdout;
      });

      const unreadable = (err: { readonly message: string }) =>
        new GitHubError({
          problem: "unreachable",
          message: serverMessages()("github.parseFailed", { message: err.message }),
        });

      /** Takes from an answer whether `host` is still to be asked. Returns until when it is not, if it has refused. */
      const pace = Effect.fnUntraced(function* (host: string, headers: ReadonlyMap<string, string>, refused: boolean) {
        const now = yield* Clock.currentTimeMillis;
        const numberOf = (name: string) => {
          const value = headers.get(name);
          return value === undefined ? undefined : Number(value);
        };
        const remaining = numberOf("x-ratelimit-remaining");
        const reset = numberOf("x-ratelimit-reset");
        const resetAt = reset === undefined ? undefined : reset * 1000;
        if (refused) {
          const refusals = (pauses.get(host)?.refusals ?? 0) + 1;
          const wait = numberOf("retry-after");
          const until =
            wait !== undefined
              ? now + wait * 1000
              : remaining === 0 && resetAt !== undefined
                ? resetAt
                : now + Math.min(COOLDOWN_MILLIS * 2 ** (refusals - 1), MAX_COOLDOWN_MILLIS);
          pauses.set(host, { until, refusals });
          return until;
        }
        const limit = numberOf("x-ratelimit-limit");
        // One of a company's own may have no limit, and then says nothing of it.
        if (remaining !== undefined && limit !== undefined && resetAt !== undefined && remaining < limit * RESERVE) {
          pauses.set(host, { until: resetAt, refusals: 0 });
        } else {
          pauses.delete(host);
        }
        return undefined;
      });

      /** The one on GitHub that `gh` takes for the repository's, by its remotes. They are the key, so that a change is seen. */
      const repositories = yield* Cache.makeWith(
        Effect.fnUntraced(function* (key: string) {
          const [cwd = ""] = key.split("\n", 1);
          const stdout = yield* run(cwd, ["repo", "view", "--json=url"]);
          const { url } = yield* decodeRepository(stdout).pipe(Effect.mapError(unreadable));
          return repositoryOf(url);
        }),
        {
          capacity: 64,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
        },
      );

      const repositoryIn = Effect.fnUntraced(function* (cwd: string) {
        const remotes = yield* git
          .run(cwd, ["config", "--get-regexp", "^remote\\."], { readOnly: true })
          .pipe(Effect.mapError(({ message }) => new GitHubError({ problem: "unreachable", message })));
        return yield* Cache.get(repositories, `${cwd}\n${remotes.stdout}`);
      });

      const findAll = Effect.fn("GitHub.findAll")(function* (
        host: string,
        branches: ReadonlyArray<FindPullRequests>,
      ): Effect.fn.Return<ReadonlyArray<Exit.Exit<ReadonlyArray<RemotePullRequest>, GitHubError>>, GitHubError> {
        const args = ["api", "graphql", `--hostname=${host}`, "--include", "--input=-"];
        const output = yield* collect(args, { input: queryFor(branches) });
        const { headers, body } = splitResponse(output.stdout);
        const refused = output.exitCode !== 0 && RATE_LIMITED.test(output.stderr);
        const retryAt = yield* pace(host, headers, refused);
        if (retryAt !== undefined) {
          return yield* new GitHubError({ problem: "rateLimited", message: output.stderr.trim(), retryAt });
        }
        // `gh` also fails if there is an answer for only some of the branches.
        const { data, errors = [] } = yield* decodeAnswer(body).pipe(
          Effect.mapError((err) => (output.exitCode === 0 ? unreadable(err) : failureOf(args, output))),
        );
        if (data == null) return yield* failureOf(args, output);
        return yield* Effect.forEach(branches, (_, i) => {
          const alias = aliasOf(i);
          const error = errors.find(({ path }) => path == null || path[0] === alias);
          return Effect.exit(
            error === undefined
              ? decodeBranch(data[alias]).pipe(Effect.mapBoth({ onSuccess: pullRequestsOf, onFailure: unreadable }))
              : Effect.fail(new GitHubError({ problem: "unreachable", message: error.message })),
          );
        });
      });

      const resolver = RequestResolver.makeGrouped<FindPullRequests, string>({
        key: ({ request }) => request.host,
        resolver: Effect.fnUntraced(function* (entries, host) {
          const exits = yield* findAll(
            host,
            entries.map(({ request }) => request),
          );
          for (const [i, exit] of exits.entries()) entries[i]?.completeUnsafe(exit);
        }),
      }).pipe(RequestResolver.setDelay(BATCH_DELAY), RequestResolver.batchN(BATCH_SIZE));

      const pullRequests: GitHub["Service"]["pullRequests"] = Effect.fn("GitHub.pullRequests")(function* ({
        cwd,
        branch,
        background,
      }) {
        const repository = yield* repositoryIn(cwd);
        const until = pauses.get(repository.host)?.until ?? 0;
        if (background && until > (yield* Clock.currentTimeMillis)) {
          return yield* new GitHubError({
            problem: "rateLimited",
            message: serverMessages()("github.rateLimited"),
            retryAt: until,
          });
        }
        return yield* Effect.request(new FindPullRequests({ ...repository, branch }), resolver);
      });

      const merge: GitHub["Service"]["merge"] = Effect.fn("GitHub.merge")(function* (input) {
        // Never `--delete-branch`: that also deletes the local one, which the worktree has checked out.
        yield* run(input.cwd, [
          "pr",
          "merge",
          input.url,
          `--${input.method}`,
          `--match-head-commit=${input.headOid}`,
          ...(input.auto ? ["--auto"] : []),
        ]);
      });

      const cancelAutoMerge = Effect.fn("GitHub.cancelAutoMerge")(function* (cwd: string, url: string) {
        yield* run(cwd, ["pr", "merge", url, "--disable-auto"]);
      });

      const markReady = Effect.fn("GitHub.markReady")(function* (cwd: string, url: string) {
        yield* run(cwd, ["pr", "ready", url]);
      });

      const rerunFailed = Effect.fn("GitHub.rerunFailed")(function* (cwd: string, url: string, id: string) {
        const { host, owner, name } = repositoryOf(url);
        yield* run(cwd, ["run", "rerun", id, "--failed", `--repo=${host}/${owner}/${name}`]);
      });

      return GitHub.of({ pullRequests, merge, cancelAutoMerge, markReady, rerunFailed });
    }),
  );
}
