import { Clock, Context, Effect, Equal, Layer, PubSub, Schedule, Semaphore, Stream } from "effect";
import { serverMessages } from "../host/ServerLanguage";
import {
  actionsRunOf,
  checksState,
  GitHubFailed,
  type MergeMethod,
  placeAt,
  projectWorktrees,
  repositoryName,
  type PullRequest,
  PullRequestNotFound,
  PullRequestNotice,
  PullRequestUpdated,
  WorktreeNotFound,
  type WorktreePullRequest,
} from "@hiramake/protocol";
import { plain } from "../providers/notifications";
import { EventStore } from "../store/EventStore";
import { Git } from "./Git";
import { GitHub, type GitHubError, type RemotePullRequest } from "./GitHub";
import { MainWorktreeSync } from "./MainWorktreeSync";
import { isDue, isStale, type Reading, retryAfter } from "./pullRequestPace";

/** How often `watch` looks for worktrees whose pull request has to be read again. */
const TICK = "5 seconds";
/** How many worktrees `watch` reads at once. GitHub is asked for ten in one query. */
const MAX_READS = 20;
/** How far back a pull request's commits are looked for in the worktree. */
const MAX_COMMITS = 200;

interface Target {
  readonly path: string;
  readonly number: number;
}

type ActionError = WorktreeNotFound | PullRequestNotFound | GitHubFailed;

/**
 * The pull request of each worktree's branch, and of the one checked out in a repository's own folder. GitHub is
 * asked again and again (`watch`), for all worktrees at once, and the less often the longer nothing has changed
 * (`pullRequestPace`). What the user looks at is read again if it is old. `gh event` could tell of changes, but takes a
 * process for each pull request, and leaves out single checks.
 */
export class PullRequestService extends Context.Service<
  PullRequestService,
  {
    /** What is known. Asks GitHub only if it never was. */
    get(path: string): Effect.Effect<WorktreePullRequest, WorktreeNotFound>;
    /** What is known, or null while nothing is. If that is nothing, or old, GitHub is asked, but not waited for. */
    peek(path: string): Effect.Effect<WorktreePullRequest | null, WorktreeNotFound>;
    /** What is known, or null while nothing is. GitHub is not asked, however old that is: `watch` sees to it. */
    known(path: string): Effect.Effect<WorktreePullRequest | null, WorktreeNotFound>;
    /** Asks GitHub now. */
    refresh(path: string): Effect.Effect<WorktreePullRequest, WorktreeNotFound>;
    /** Begins to ask GitHub and does not wait for it, as when something may have been pushed. */
    startRefresh(path: string): Effect.Effect<void>;
    /** Whether it is merged then: a queue takes its time, as does `auto`. */
    merge(
      target: Target & { readonly headOid: string; readonly method: MergeMethod; readonly auto: boolean },
    ): Effect.Effect<{ readonly merged: boolean }, ActionError>;
    cancelAutoMerge(target: Target): Effect.Effect<void, ActionError>;
    markReady(target: Target): Effect.Effect<void, ActionError>;
    rerunFailedChecks(target: Target): Effect.Effect<void, ActionError>;
    /** Refreshes what is due. */
    readonly refreshDue: Effect.Effect<void>;
    /** One whenever something else is known. */
    readonly updates: Stream.Stream<PullRequestUpdated>;
    /** One when the checks have passed, or one has failed, that were not over before. */
    readonly notices: Stream.Stream<PullRequestNotice>;
  }
>()("hiramake/server/PullRequestService") {
  static readonly layer = Layer.effect(
    PullRequestService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const github = yield* GitHub;
      const mainWorktrees = yield* MainWorktreeSync;
      const scope = yield* Effect.scope;
      const updated = yield* Effect.acquireRelease(PubSub.unbounded<PullRequestUpdated>(), PubSub.shutdown);
      const noticed = yield* Effect.acquireRelease(PubSub.unbounded<PullRequestNotice>(), PubSub.shutdown);
      const readings = new Map<string, Reading>();
      const locks = new Map<string, Semaphore.Semaphore>();

      /** One read at a time for each worktree, so that an older answer never replaces a newer one. */
      const lockOf = (path: string) => {
        const lock = locks.get(path) ?? Semaphore.makeUnsafe(1);
        locks.set(path, lock);
        return lock;
      };

      const locate = Effect.fnUntraced(function* (rawPath: string) {
        const place = placeAt(yield* store.workspace, rawPath);
        if (place === undefined) return yield* new WorktreeNotFound({ path: rawPath });
        const { repository, worktree } = place;
        return { repository, worktree, path: worktree?.path ?? repository.cwd };
      });
      type Place = Effect.Success<ReturnType<typeof locate>>;

      /** The commits by which a pull request is known to be the branch's: a fork may have a branch of the same name. */
      const commitsOf = Effect.fnUntraced(function* (cwd: string, branch: string) {
        const { stdout } = yield* git.run(
          cwd,
          ["rev-list", `--max-count=${MAX_COMMITS}`, "HEAD", `--glob=refs/remotes/*/${branch}`],
          { readOnly: true },
        );
        const head = yield* git.run(cwd, ["rev-parse", "--verify", "-q", "HEAD"], { readOnly: true });
        return { head: head.stdout.trim(), commits: new Set(stdout.split("\n").filter(Boolean)) };
      });

      /** What there is now. Without an answer from GitHub, that is still what it said last of the same branch. */
      const look = Effect.fnUntraced(function* (
        { repository, worktree, path }: Place,
        before: PullRequest | null,
        background: boolean,
      ): Effect.fn.Return<WorktreePullRequest> {
        const branch = yield* git.currentBranch(path);
        if (branch === undefined) return { pullRequest: null, problem: null };
        const last = before?.branch === branch ? before : null;
        return yield* Effect.gen(function* () {
          const [{ head, commits }, listed] = yield* Effect.all(
            [commitsOf(path, branch), github.pullRequests({ cwd: repository.cwd, branch, background })],
            { concurrency: "unbounded" },
          );
          const found = listed.filter((pullRequest) =>
            pullRequest.state === "open"
              ? [...pullRequest.commits].some((oid) => commits.has(oid))
              : // An earlier branch of the same name, or commits made since the merge, are not taken for merged.
                pullRequest.commits.has(head),
          );
          const chosen = found.find(({ state }) => state === "open") ?? found[0];
          return {
            pullRequest: chosen === undefined ? null : ofPlace(chosen, head, worktree?.branch === branch),
            problem: null,
          };
        }).pipe(
          Effect.catchTag("GitHubError", ({ problem, message, retryAt }) =>
            Effect.as(Effect.logDebug(`Pull request of ${path} not read: ${message}`), {
              pullRequest: last,
              problem,
              ...(retryAt === undefined ? {} : { retryAt }),
            }),
          ),
          Effect.catchTag("GitError", ({ message }) =>
            Effect.as(Effect.logWarning(`Pull request of ${path} not read: ${message}`), {
              pullRequest: last,
              problem: null,
            }),
          ),
        );
      });

      const readUnlocked = Effect.fn("PullRequestService.read")(function* (place: Place, background: boolean) {
        const { path } = place;
        const previous = readings.get(path);
        const before = previous?.known.pullRequest ?? null;
        const known = yield* look(place, before, background);
        const after = known.pullRequest;
        const at = yield* Clock.currentTimeMillis;
        const outcome = outcomeOf(before?.number === after?.number ? before : null, after, previous?.hasNews ?? false);
        // One that waits until a given time was not even asked for.
        const failures =
          known.problem === "unreachable" || (known.problem === "rateLimited" && known.retryAt === undefined)
            ? (previous?.failures ?? 0) + 1
            : 0;
        readings.set(path, {
          known,
          at,
          changedAt: previous !== undefined && Equal.equals(before, after) ? previous.changedAt : at,
          hasNews: outcome.hasNews,
          failures,
          retryAt: known.retryAt ?? retryAfter(known.problem, failures, at),
        });
        if (!Equal.equals(previous?.known, known)) {
          yield* PubSub.publish(updated, PullRequestUpdated.make({ path }));
        }
        const project = projectWorktrees(yield* store.workspace).get(place.worktree?.worktreeId ?? "");
        // Its thread sees to them by itself. If it can't, the lead of the project tells the user.
        const isSeenTo =
          outcome.kind === "checksFailed" && project?.settings.autoFix === true && project.paused === null;
        if (after !== null && outcome.kind !== null && !isSeenTo) {
          yield* PubSub.publish(
            noticed,
            PullRequestNotice.make({
              path,
              title: `#${after.number} ${after.title}`,
              place: `${repositoryName(place.repository)} · ${after.branch}`,
              kind: outcome.kind,
              text: noticeText(after),
            }),
          );
        }
        return known;
      });

      /** Reads it if what is known by then is as `isWanted` says: another read may have been on its way. */
      const readIf = (
        place: Place,
        background: boolean,
        isWanted: (reading: Reading | undefined, now: number) => boolean,
      ) =>
        Effect.gen(function* () {
          const reading = readings.get(place.path);
          const isKnown = reading !== undefined && !isWanted(reading, yield* Clock.currentTimeMillis);
          return isKnown ? reading.known : yield* readUnlocked(place, background);
        }).pipe(Semaphore.withPermits(lockOf(place.path), 1));

      const refresh = Effect.fnUntraced(function* (rawPath: string) {
        return yield* readIf(yield* locate(rawPath), false, () => true);
      });

      const startRefresh = (path: string) =>
        locate(path).pipe(
          Effect.flatMap((place) => readIf(place, true, () => true)),
          // Removed in the meantime.
          Effect.catchTag("WorktreeNotFound", () => Effect.void),
          Effect.forkIn(scope),
          Effect.asVoid,
        );

      const get = Effect.fnUntraced(function* (rawPath: string) {
        const place = yield* locate(rawPath);
        const known = readings.get(place.path)?.known;
        return known ?? (yield* readIf(place, false, (reading) => reading === undefined));
      });

      const peek = Effect.fnUntraced(function* (rawPath: string) {
        const place = yield* locate(rawPath);
        const reading = readings.get(place.path);
        if (isStale(reading, yield* Clock.currentTimeMillis)) {
          yield* readIf(place, true, isStale).pipe(Effect.forkIn(scope));
        }
        return reading?.known ?? null;
      });

      const known = (rawPath: string) => Effect.map(locate(rawPath), ({ path }) => readings.get(path)?.known ?? null);

      /** Does something to the open pull request that is meant, and reads what came of it. */
      const act = Effect.fnUntraced(function* (
        { path: rawPath, number }: Target,
        run: (cwd: string, pullRequest: PullRequest) => Effect.Effect<void, GitHubError>,
      ) {
        const { path } = yield* locate(rawPath);
        const { pullRequest } = yield* get(path);
        if (pullRequest?.number !== number || pullRequest.state !== "open") {
          return yield* new PullRequestNotFound({ path, number });
        }
        const exit = yield* run(path, pullRequest).pipe(
          Effect.mapError(({ message }) => new GitHubFailed({ message })),
          Effect.exit,
        );
        const now = yield* Clock.currentTimeMillis;
        const reading = readings.get(path);
        // GitHub may take a moment to say so itself.
        if (reading !== undefined) readings.set(path, { ...reading, changedAt: now });
        // Also after a refusal, which is mostly for something not known here yet.
        const after = yield* refresh(path);
        yield* exit;
        return after;
      });

      const merge: PullRequestService["Service"]["merge"] = Effect.fn("PullRequestService.merge")(function* ({
        headOid,
        method,
        auto,
        ...target
      }) {
        const { pullRequest } = yield* act(target, (cwd, { url }) => github.merge({ cwd, url, headOid, method, auto }));
        // A merged one that the worktree has gone on from is no longer its own.
        const merged = pullRequest?.number !== target.number || pullRequest.state === "merged";
        if (merged) yield* mainWorktrees.startPullAnew;
        return { merged };
      });

      const cancelAutoMerge = Effect.fn("PullRequestService.cancelAutoMerge")((target: Target) =>
        Effect.asVoid(act(target, (cwd, { url }) => github.cancelAutoMerge(cwd, url))),
      );

      const markReady = Effect.fn("PullRequestService.markReady")((target: Target) =>
        Effect.asVoid(act(target, (cwd, { url }) => github.markReady(cwd, url))),
      );

      const rerunFailedChecks = Effect.fn("PullRequestService.rerunFailedChecks")((target: Target) =>
        Effect.asVoid(
          act(target, (cwd, { url, checks }) => {
            const failed = checks.filter(({ status }) => status === "failed");
            const runs = new Set(failed.flatMap((check) => actionsRunOf(check) ?? []));
            return Effect.forEach(runs, (run) => github.rerunFailed(cwd, url, run), { discard: true });
          }),
        ),
      );

      const refreshDue = Effect.gen(function* () {
        const { repositories, worktrees } = yield* store.workspace;
        const now = yield* Clock.currentTimeMillis;
        const paths = [
          ...[...repositories.values()].filter(({ removed }) => !removed).map(({ cwd }) => cwd),
          ...[...worktrees.values()]
            .filter(({ removed, repositoryId }) => !removed && repositories.get(repositoryId)?.removed === false)
            .map(({ path }) => path),
        ];
        yield* Effect.forEach(
          paths.filter((path) => isDue(readings.get(path), now)),
          (path) =>
            locate(path).pipe(
              Effect.flatMap((place) => readIf(place, true, isDue)),
              Effect.ignore,
            ),
          { concurrency: MAX_READS, discard: true },
        );
      });

      return PullRequestService.of({
        get,
        peek,
        known,
        refresh,
        startRefresh,
        merge,
        cancelAutoMerge,
        markReady,
        rerunFailedChecks,
        refreshDue,
        updates: Stream.unwrap(Effect.map(PubSub.subscribe(updated), Stream.fromSubscription)),
        notices: Stream.unwrap(Effect.map(PubSub.subscribe(noticed), Stream.fromSubscription)),
      });
    }),
  );

  /** Follows every listed worktree's pull request, also when an agent or a terminal may have pushed. */
  static readonly watch = Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* EventStore;
      const pullRequests = yield* PullRequestService;
      yield* store.live.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* ({ event }) {
            const { repositories, worktrees, threads } = yield* store.workspace;
            const path =
              event._tag === "TurnCompleted"
                ? threads.get(event.threadId)?.cwd
                : event._tag === "RepositoryBranchChanged"
                  ? repositories.get(event.repositoryId)?.cwd
                  : event._tag === "WorktreeBranchRenamed"
                    ? worktrees.get(event.worktreeId)?.path
                    : undefined;
            if (path !== undefined) yield* pullRequests.startRefresh(path);
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* pullRequests.refreshDue.pipe(Effect.repeat(Schedule.spaced(TICK)), Effect.forkScoped);
    }),
  );
}

const ofPlace = (
  { commits: _, ...pullRequest }: RemotePullRequest,
  localOid: string,
  ofWorktree: boolean,
): PullRequest => ({ ...pullRequest, localOid, ofWorktree });

/**
 * Whether the user is to be told how the checks went, now that they are as in `after`. `before` is the same pull
 * request as it was. That all have passed takes two readings: between two jobs of which one needs the other, GitHub
 * lists only the first.
 */
const outcomeOf = (
  before: PullRequest | null,
  after: PullRequest | null,
  hadNews: boolean,
): { readonly kind: PullRequestNotice["kind"] | null; readonly hasNews: boolean } => {
  if (after?.state !== "open") return { kind: null, hasNews: false };
  const state = checksState(after);
  const isSame = before !== null && before.headOid === after.headOid && checksState(before) === state;
  const hasNews = state !== "none" && (state === "pending" || (before !== null && (hadNews || !isSame)));
  if (hasNews && state === "failed") return { kind: "checksFailed", hasNews: false };
  if (hasNews && state === "passed" && isSame) return { kind: "checksPassed", hasNews: false };
  return { kind: null, hasNews };
};

const noticeText = ({ checks }: PullRequest): string => {
  const failed = checks.filter(({ status }) => status === "failed");
  return failed.length > 0
    ? plain(failed.map(({ name }) => name).join(", "))
    : serverMessages()("notification.checksPassed", {
        count: checks.filter(({ status }) => status === "passed").length,
      });
};
