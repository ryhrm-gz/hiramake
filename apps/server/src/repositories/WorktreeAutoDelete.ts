import { Clock, Context, Duration, Effect, Layer, Schedule, Scope, Stream } from "effect";
import {
  type AutoDeleteWorktree,
  isAtWork,
  mergedByPullRequest,
  normalizeCwd,
  projectWorktrees,
  type ThreadState,
  worktreeAt,
  type WorktreeState,
} from "@hiramake/protocol";
import { GitService } from "../git/GitService";
import { PullRequestService } from "../git/PullRequestService";
import { TerminalService } from "../host/TerminalService";
import { EventStore } from "../store/EventStore";
import { WorktreeService } from "./WorktreeService";

const DAY_MS = 24 * 60 * 60 * 1000;

const DELAYS: Readonly<Record<Exclude<AutoDeleteWorktree, "off" | "onLeave">, number>> = {
  after24Hours: DAY_MS,
  after7Days: 7 * DAY_MS,
};

/** How long after server startup auto-delete waits before deleting while no client has reported its shown worktree yet. */
export const WorktreeAutoDeleteStartupGrace = Context.Reference<Duration.Input>(
  "hiramake/server/WorktreeAutoDeleteStartupGrace",
  { defaultValue: () => "15 seconds" },
);

/** How often the server checks whether merged worktrees have passed their configured retention window. */
export const WorktreeAutoDeleteSweepInterval = Context.Reference<Duration.Input>(
  "hiramake/server/WorktreeAutoDeleteSweepInterval",
  { defaultValue: () => "5 minutes" },
);

/** Whether the thread still needs the user or the agent, so its worktree must stay. */
const blocksAutoDelete = (thread: ThreadState): boolean =>
  isAtWork(thread) ||
  thread.queuedMessages.length > 0 ||
  thread.usageStop?.reached != null ||
  thread.pendingApprovals.length > 0 ||
  thread.unread;

/**
 * Automatically removes worktrees whose pull request is merged according to `settings.autoDeleteWorktree`.
 * Never removes a worktree that is currently shown in a client, belongs to a project, has uncommitted or unmerged
 * changes, has unread or active threads, or has a running terminal or run command.
 */
export class WorktreeAutoDelete extends Context.Service<
  WorktreeAutoDelete,
  {
    /** Records which worktree a client currently shows, and checks the one it left in the background. */
    setShown(clientId: string, path: string | null): Effect.Effect<void>;
    /** Forgets a disconnected client, and checks the worktree it was showing in the background. */
    disconnectClient(clientId: string): Effect.Effect<void>;
    /** Evaluates one worktree path now and removes it if eligible. */
    checkPath(path: string): Effect.Effect<void>;
    /** Evaluates every active worktree now and removes those that are eligible. */
    readonly checkAll: Effect.Effect<void>;
  }
>()("hiramake/server/WorktreeAutoDelete") {
  static readonly layer = Layer.effect(
    WorktreeAutoDelete,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const worktrees = yield* WorktreeService;
      const gitService = yield* GitService;
      const pullRequests = yield* PullRequestService;
      const terminals = yield* TerminalService;
      const scope = yield* Scope.Scope;
      const startupGraceMs = Duration.toMillis(Duration.fromInputUnsafe(yield* WorktreeAutoDeleteStartupGrace));
      const startedAt = yield* Clock.currentTimeMillis;

      /** Currently shown worktree path per client id. */
      const shownByClient = new Map<string, string | null>();
      /** Worktrees whose teardown failed during auto-delete; left for manual removal. */
      const failedTeardown = new Set<string>();
      /** Worktree ids currently being evaluated or removed. */
      const inFlight = new Set<string>();

      const isShown = (path: string): boolean => [...shownByClient.values()].includes(path);

      const checkWorktree = Effect.fn("WorktreeAutoDelete.checkWorktree")(function* (worktree: WorktreeState) {
        const { worktreeId, path: worktreePath } = worktree;
        if (inFlight.has(worktreeId) || failedTeardown.has(worktreeId)) return;
        inFlight.add(worktreeId);
        yield* Effect.gen(function* () {
          const workspace = yield* store.workspace;
          const mode = workspace.settings.autoDeleteWorktree;
          if (mode === "off") return;

          const current = workspace.worktrees.get(worktreeId);
          if (current === undefined || current.removed) return;
          if (workspace.repositories.get(current.repositoryId)?.removed !== false) return;
          if (isShown(worktreePath)) return;
          if (projectWorktrees(workspace).has(worktreeId)) return;

          const now = yield* Clock.currentTimeMillis;
          if (shownByClient.size === 0 && now - startedAt < startupGraceMs) return;

          const threads = [...workspace.threads.values()].filter((thread) => thread.worktreeId === worktreeId);
          if (threads.some((thread) => thread.project !== null && workspace.projects.has(thread.project.projectId))) {
            return;
          }
          if (threads.some(blocksAutoDelete)) return;

          const openTerminals = yield* terminals.list(worktreePath);
          if (openTerminals.some((terminal) => terminal.status === "running")) return;

          const known = yield* pullRequests.known(worktreePath).pipe(Effect.orElseSucceed(() => null));
          const pr = known?.pullRequest ?? null;
          if (pr === null || pr.state !== "merged" || pr.mergedAt === null || !pr.ofWorktree) return;

          const status = yield* gitService.getStatus(worktreePath).pipe(Effect.orElseSucceed(() => null));
          if (status === null || status.branch !== current.branch || !mergedByPullRequest(status, pr)) return;

          if (mode !== "onLeave") {
            const usedAt = [pr.mergedAt, ...threads.map(({ lastActiveAt }) => lastActiveAt)].map(Date.parse);
            if (now - Math.max(...usedAt) < DELAYS[mode]) return;
          }

          // Re-check right before removal in case a client opened it while git status was being read.
          if (isShown(worktreePath)) return;

          yield* worktrees.discardWorktree(worktreePath, { merged: true }).pipe(
            Effect.catchTags({
              WorktreeTeardownFailed: ({ message }) => {
                failedTeardown.add(worktreeId);
                return Effect.logWarning(`Auto-delete skipped for ${worktreePath}: ${message}`);
              },
              WorktreeInUse: () => Effect.void,
              WorktreeNotFound: () => Effect.void,
              WorktreeRemovalFailed: ({ message }) =>
                Effect.logDebug(`Auto-delete did not remove ${worktreePath}: ${message}`),
            }),
          );
        }).pipe(Effect.ensuring(Effect.sync(() => inFlight.delete(worktreeId))));
      });

      const checkPath = Effect.fn("WorktreeAutoDelete.checkPath")(function* (rawPath: string) {
        const worktree = worktreeAt(yield* store.workspace, rawPath);
        if (worktree !== undefined) yield* checkWorktree(worktree);
      });

      const checkAll = Effect.gen(function* () {
        const workspace = yield* store.workspace;
        if (workspace.settings.autoDeleteWorktree === "off") return;
        const active = [...workspace.worktrees.values()].filter(
          (worktree) => !worktree.removed && workspace.repositories.get(worktree.repositoryId)?.removed === false,
        );
        yield* Effect.forEach(active, checkWorktree, { concurrency: 4, discard: true });
      });

      const checkLeftInBackground = (previous: string | null) =>
        previous !== null && !isShown(previous)
          ? checkPath(previous).pipe(Effect.forkIn(scope), Effect.asVoid)
          : Effect.void;

      const setShown = Effect.fn("WorktreeAutoDelete.setShown")(function* (clientId: string, rawPath: string | null) {
        const next = rawPath === null ? null : normalizeCwd(rawPath);
        const previous = shownByClient.get(clientId) ?? null;
        shownByClient.set(clientId, next);
        if (previous !== next) yield* checkLeftInBackground(previous);
      });

      const disconnectClient = Effect.fn("WorktreeAutoDelete.disconnectClient")(function* (clientId: string) {
        const previous = shownByClient.get(clientId) ?? null;
        shownByClient.delete(clientId);
        yield* checkLeftInBackground(previous);
      });

      yield* store.live.pipe(
        Stream.runForEach(({ event }) =>
          Effect.sync(() => {
            if (event._tag === "WorktreeRemoved") failedTeardown.delete(event.worktreeId);
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      return WorktreeAutoDelete.of({ setShown, disconnectClient, checkPath, checkAll });
    }),
  );

  /** Reacts to PR, thread, terminal, settings, and project changes, and periodically sweeps retention windows. */
  static readonly watch = Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* EventStore;
      const pullRequests = yield* PullRequestService;
      const terminals = yield* TerminalService;
      const autoDelete = yield* WorktreeAutoDelete;
      const startupGrace = yield* WorktreeAutoDeleteStartupGrace;
      const sweepInterval = yield* WorktreeAutoDeleteSweepInterval;
      const scope = yield* Scope.Scope;

      const runPath = (path: string) => autoDelete.checkPath(path).pipe(Effect.forkIn(scope), Effect.asVoid);
      const runAll = autoDelete.checkAll.pipe(Effect.forkIn(scope), Effect.asVoid);

      yield* pullRequests.updates.pipe(
        Stream.runForEach(({ path }) => runPath(path)),
        Effect.forkScoped({ startImmediately: true }),
      );

      yield* terminals.updates.pipe(
        Stream.runForEach(({ cwd }) => runPath(cwd)),
        Effect.forkScoped({ startImmediately: true }),
      );

      yield* store.live.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* ({ event }) {
            switch (event._tag) {
              case "SettingsUpdated":
                if (event.autoDeleteWorktree !== undefined && event.autoDeleteWorktree !== "off") yield* runAll;
                return;
              case "ProjectDeleted":
              case "ThreadDeleted":
                return yield* runAll;
              case "ThreadRead":
              case "TurnCompleted":
              case "ThreadStopped": {
                const cwd = (yield* store.workspace).threads.get(event.threadId)?.cwd;
                if (cwd !== undefined) yield* runPath(cwd);
              }
            }
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      yield* autoDelete.checkAll.pipe(
        Effect.repeat(Schedule.spaced(sweepInterval)),
        Effect.delay(startupGrace),
        Effect.forkScoped,
      );
    }),
  );
}
