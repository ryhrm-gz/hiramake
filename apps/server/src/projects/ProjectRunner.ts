import { Cache, Clock, Context, DateTime, Effect, Layer, Stream } from "effect";
import {
  type AppEvent,
  isAtWork,
  type ProjectMessage,
  type ProjectOutcome,
  type ProjectState,
  type ProjectThread,
  type ProjectThreadChange,
  projectThreadStatus,
  type PullRequest,
  type PullRequestUpdated,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import { permissionModeOf, ProviderService, type SendError } from "../providers/ProviderService";
import { whyUnsent } from "../providers/unsent";
import { UsageStops } from "../providers/UsageStops";
import { Git } from "../git/Git";
import { GitActionService } from "../git/GitActionService";
import { GitService } from "../git/GitService";
import { PullRequestService } from "../git/PullRequestService";
import { serverMessages } from "../host/ServerLanguage";
import { WorktreeService } from "../repositories/WorktreeService";
import { EventStore } from "../store/EventStore";
import { PATROL_ENDS_MILLIS, PATROL_MILLIS, patrolFacts, patrolPrompt, patrolReport } from "./patrol";
import { requestText } from "./projectInstructions";
import {
  actionsSettledText,
  approvalsNeededText,
  mergedText,
  resultsText,
  resumedText,
  type ThreadResult,
  timerText,
} from "./projectMessages";
import {
  answerTo,
  isFollowed,
  memberPendingApprovals,
  nextToWork,
  resultsDue,
  roomIn,
  settledFixes,
  troubleOf,
  WAIT_MILLIS,
} from "./projectRules";

/** How often every project is looked at, whatever happens. */
const LOOK_EVERY = "20 seconds";

/**
 * How long a thread is left alone after its turn before it is told to repair something: GitHub takes a moment to notice
 * what was pushed.
 */
export const RepairDelay = Context.Reference<number>("hiramake/server/projects/RepairDelay", {
  defaultValue: () => 60_000,
});

/** How long the changes of a thread are taken to be still there while no branch moves. */
const RECHECK_MILLIS = 5 * 60_000;

/** The events after which there may be something to do. */
const TELLING: ReadonlySet<AppEvent["_tag"]> = new Set<AppEvent["_tag"]>([
  "TurnStarted",
  "TurnCompleted",
  "UsageStopChanged",
  "ProviderError",
  "MessageUnqueued",
  "DelegateEnded",
  "ThreadDeleted",
  "WorktreeRemoved",
  "ApprovalRequested",
  "ApprovalResolved",
  "ProjectThreadChanged",
  "ProjectActionSettled",
  "ProjectUpdated",
  "ProjectPaused",
  "ProjectUsageResumeChanged",
]);

/** The projects that `event` may leave something to do in. Each look asks git about every thread that is to be merged. */
const concerned = (
  { projects, threads }: Pick<WorkspaceState, "projects" | "threads">,
  event: AppEvent | PullRequestUpdated,
): Iterable<string> => {
  const having = (isMeant: (thread: ThreadState) => boolean) =>
    [...threads.values()].flatMap((thread) =>
      thread.project !== null && isMeant(thread) ? [thread.project.projectId] : [],
    );
  switch (event._tag) {
    // Any other error comes with the end of a turn, or changes nothing in the project.
    case "ProviderError":
      return event.unsent === true ? having(({ threadId }) => threadId === event.threadId) : [];
    case "TurnStarted":
    case "TurnCompleted":
    case "UsageStopChanged":
    case "MessageUnqueued":
    case "DelegateEnded":
      return having(({ threadId }) => threadId === event.threadId);
    case "ApprovalRequested":
    case "ApprovalResolved":
      return having(({ threadId, delegates }) => threadId === event.threadId || delegates.includes(event.threadId));
    case "PullRequestUpdated":
      return having(({ cwd }) => cwd === event.path);
    case "ProjectThreadChanged":
    case "ProjectActionSettled":
    case "ProjectUpdated":
    case "ProjectPaused":
    case "ProjectUsageResumeChanged":
      return [event.projectId];
    // Whose threads those were, or did some work for, is not known any more.
    default:
      return projects.keys();
  }
};

const iso = (millis: number): string => new Date(millis).toISOString();

const reasonOf = (err: { readonly _tag: string; readonly message?: string }): string => err.message || err._tag;

/**
 * Has each project go on by itself: starts the threads that wait, finds how those that are done came out, wakes the lead
 * once there is something for it to look at, has threads repair their pull requests and notices what was merged.
 *
 * Each look goes by what is saved, and leaves the project so that the next one finds nothing to do. So it does not matter
 * what was missed while the server did not run, or how often it looks.
 */
export class ProjectRunner extends Context.Service<
  ProjectRunner,
  {
    /** Begins to look at the project, once a look that is under way is over, and does not wait for it. */
    look(projectId: string): Effect.Effect<void>;
    /**
     * The same for every project, and has git compare every thread that waits for the user anew: they are back, maybe
     * from a terminal in which they threw something away.
     */
    readonly lookAnew: Effect.Effect<void>;
  }
>()("hiramake/server/projects/ProjectRunner") {
  static readonly layer = Layer.effect(
    ProjectRunner,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const providers = yield* ProviderService;
      const worktrees = yield* WorktreeService;
      const git = yield* Git;
      const gitService = yield* GitService;
      const gitActions = yield* GitActionService;
      const pullRequests = yield* PullRequestService;
      const usageStops = yield* UsageStops;
      const repairDelay = yield* RepairDelay;
      const scope = yield* Effect.scope;

      const projectNow = (projectId: string) => Effect.map(store.workspace, ({ projects }) => projects.get(projectId));

      /** Changes the entry of a thread, unless `next` finds nothing to change in what it is by now. */
      const change = (projectId: string, itemId: string, next: (item: ProjectThread) => ProjectThreadChange | null) =>
        store.appendFrom(({ projects }) => {
          const item = projects.get(projectId)?.threads.find((other) => other.itemId === itemId);
          const changed = item === undefined ? null : next(item);
          return changed === null ? [] : [{ _tag: "ProjectThreadChanged", projectId, itemId, change: changed }];
        });

      const fail = (projectId: string, itemId: string, text: string) =>
        Effect.flatMap(DateTime.now, (now) =>
          change(projectId, itemId, () => ({
            stage: "started",
            held: null,
            report: { outcome: "failed", text, at: DateTime.formatIso(now) },
          })),
        );

      /** The files that the thread's branch changes, committed or not. Null where that can't be told. */
      const changedFiles = ({ cwd }: ThreadState) =>
        gitService.getBranchChanges(cwd).pipe(
          Effect.map(({ totalFiles }) => totalFiles),
          Effect.orElseSucceed(() => null),
        );

      /**
       * The thread's pull request as it was read last. A look does not ask GitHub: it comes every few seconds, while
       * `PullRequestService` follows every worktree in its own time, and has the project looked at once one changes.
       */
      const pullRequestOf = ({ cwd }: ThreadState) =>
        pullRequests.known(cwd).pipe(
          Effect.map((known) => known?.pullRequest ?? null),
          Effect.orElseSucceed((): PullRequest | null => null),
        );

      /** How the last turn of a thread came out, once it is over and nothing more comes by itself. */
      const report = Effect.fnUntraced(function* (project: ProjectState, item: ProjectThread) {
        const { projectId } = project;
        const { itemId, threadId } = item;
        if (threadId === null) return;
        const thread = (yield* store.workspace).threads.get(threadId);
        if (thread === undefined || isAtWork(thread)) return;
        // One that only could not go on with its queue is over as it was before, once the user has emptied that.
        const isKnown = ({ report }: ProjectThread) =>
          report !== null && (report.unsent !== true || thread.queuedMessages.length > 0);
        if (isKnown(item)) return;
        const events = (yield* store.threadEvents(threadId, 0)).map(({ event }) => event);
        const end = events.findLast((event) => event._tag === "TurnCompleted");
        const last = end?._tag === "TurnCompleted" ? end : undefined;
        const unsent = last?.status === "completed" ? whyUnsent(thread, events) : null;
        // It goes on with the next message.
        if (last?.status === "completed" && thread.queuedMessages.length > 0 && unsent === null) return;
        const said = events.findLast(
          (event) =>
            event._tag === "MessageCompleted" &&
            event.turnId === last?.turnId &&
            event.parentToolUseId === undefined &&
            event.text.trim() !== "",
        );
        const words = said?._tag === "MessageCompleted" ? said.text : "";
        const files = yield* changedFiles(thread);
        const at = DateTime.formatIso(yield* DateTime.now);
        yield* change(projectId, itemId, (now) => {
          if (isKnown(now)) return null;
          if (unsent !== null) return { report: { outcome: "failed", text: unsent, at, unsent: true } };
          const { declared } = now;
          const outcome = ((): ProjectOutcome => {
            if (last === undefined || last.status === "interrupted") return "stopped";
            // It stopped because a usage limit was reached, and goes on once the plan resets.
            if (thread.usageStop?.reached != null) return "stopped";
            if (last.status === "error") return "failed";
            if (declared?.outcome === "decision") return "decision";
            // Whatever it says, changes have to be looked at, and without any there is nothing to merge.
            if (files === null) return declared?.outcome ?? "review";
            return files > 0 ? "review" : "done";
          })();
          const text = outcome === "failed" ? (last?.error ?? "") : (declared?.text ?? words);
          return { report: { outcome, text, at }, completed: outcome === "done" ? "reported" : null };
        });
      });

      /** What the user asked for last in the lead's own conversation. */
      const askedLast = (leadId: string) =>
        Effect.map(store.threadEvents(leadId, 0), (events) => {
          const asked = events.findLast(
            ({ event }) =>
              (event._tag === "TurnStarted" || event._tag === "TurnSteered") &&
              event.project === undefined &&
              event.report === undefined &&
              event.usage === undefined,
          )?.event;
          return asked?._tag === "TurnStarted" || asked?._tag === "TurnSteered" ? asked.text : null;
        });

      const tellLead = Effect.fnUntraced(function* (
        { leadId: threadId }: ProjectState,
        message: ProjectMessage,
        forAgent: string,
      ) {
        yield* providers.steerTurn(threadId, { text: "", project: message, forAgent }).pipe(
          // Once is enough. The threads are still where the user sees them.
          Effect.catch((err: SendError) =>
            store.append({
              _tag: "ProviderError",
              threadId,
              message: serverMessages()("project.leadNotTold", { reason: reasonOf(err) }),
            }),
          ),
        );
      });

      const resultOf = Effect.fnUntraced(function* (item: ProjectThread, outcome: ProjectOutcome | null) {
        const { threads, worktrees } = yield* store.workspace;
        const thread = threads.get(item.threadId ?? "");
        const worktree = worktrees.get(thread?.worktreeId ?? "");
        return {
          item,
          outcome,
          folder: thread?.cwd ?? null,
          branch: worktree?.branch ?? null,
          files: thread === undefined ? null : yield* changedFiles(thread),
        } satisfies ThreadResult;
      });

      const tellResults = Effect.fnUntraced(function* (project: ProjectState) {
        const { projectId, leadId } = project;
        const now = yield* Clock.currentTimeMillis;
        const { ended, overdue } = resultsDue(project, now);
        for (const [items, isOverdue] of [
          [ended, false],
          [overdue, true],
        ] as const) {
          if (items.length === 0) continue;
          const results = yield* Effect.forEach(items, (item) => resultOf(item, item.report?.outcome ?? null));
          // Before the message, so that the lead is never told twice.
          for (const { itemId } of items) {
            yield* change(projectId, itemId, () => ({ awaitedUntil: isOverdue ? iso(now + WAIT_MILLIS) : null }));
          }
          yield* tellLead(
            project,
            {
              _tag: "Results",
              items: results.map(({ item: { itemId, title }, outcome }) => ({ itemId, title, outcome })),
              overdue: isOverdue,
            },
            resultsText(results, { overdue: isOverdue, asked: yield* askedLast(leadId) }),
          );
        }
      });

      /** Where a repository's branches are, here and as last seen on its remotes, and where each is checked out. */
      const branchesOf = Effect.fnUntraced(
        function* (repositoryId: string) {
          const repository = (yield* store.workspace).repositories.get(repositoryId);
          if (repository === undefined) return "";
          const format = "--format=%(objectname) %(refname) %(worktreepath)";
          const args = ["for-each-ref", format, "refs/heads", "refs/remotes"];
          return (yield* git.run(repository.cwd, args, { readOnly: true })).stdout;
        },
        Effect.orElseSucceed(() => ""),
      );

      /**
       * Where the branches were when a thread was last found to have changes that are not merged. It is kept for the
       * report that the thread waits with, so the next one is checked anew, and nothing stays of a thread that is gone.
       */
      let unmerged = new WeakMap<object, { readonly branches: string; readonly at: number }>();

      /**
       * Whether a thread has changes that are not merged. Every look asks this for as long as the user takes, and git
       * needs several processes to tell. But a merge moves a branch, wherever it is done, so none is needed while all
       * `branches` are where they were. Only changes that were never committed can go without that, which is noticed
       * once the user is back in the app (`lookAnew`), or else a little later.
       */
      const isUnmerged = Effect.fnUntraced(function* (report: object, { cwd }: ThreadState, branches: string) {
        const now = yield* Clock.currentTimeMillis;
        // What a look finds that has begun before `lookAnew` is forgotten with the rest.
        const known = unmerged;
        const last = known.get(report);
        if (last?.branches === branches && now - last.at < RECHECK_MILLIS) return true;
        // Where that can't be told, it stays with the user.
        const found = yield* gitService.hasBranchChanges(cwd).pipe(Effect.orElseSucceed(() => true));
        if (found) known.set(report, { branches, at: now });
        return found;
      });

      /** Why nothing is left to do in the thread, or null if something is. */
      const completionOf = Effect.fnUntraced(function* (
        item: ProjectThread,
        thread: ThreadState,
        branches: Effect.Effect<string>,
      ) {
        const worktree = (yield* store.workspace).worktrees.get(thread.worktreeId ?? "");
        if (worktree?.removed === true) return "user" as const;
        if ((yield* pullRequestOf(thread))?.state === "merged") return "merged" as const;
        if (item.report?.outcome !== "review") return null;
        if (yield* isUnmerged(item.report, thread, yield* branches)) return null;
        // The user merged it here, or else threw it away.
        const committed = yield* git.hasCommitted(thread.cwd).pipe(Effect.orElseSucceed(() => false));
        return committed ? ("merged" as const) : ("user" as const);
      });

      const completeMerged = Effect.fnUntraced(function* (project: ProjectState) {
        const { projectId, leadId, threads, settings, paused } = project;
        const merged: Array<ProjectThread> = [];
        // Read once for all threads of a repository, before they are checked. What moves after that, the next look sees.
        const branches = yield* Cache.make({ capacity: Infinity, lookup: branchesOf });
        for (const item of threads.filter(isFollowed)) {
          if (item.threadId === null || item.held !== null) continue;
          const thread = (yield* store.workspace).threads.get(item.threadId);
          if (thread !== undefined && (item.report === null || isAtWork(thread))) continue;
          // The user deleted it.
          const completed =
            thread === undefined ? "user" : yield* completionOf(item, thread, Cache.get(branches, item.repositoryId));
          if (completed === null) continue;
          yield* change(projectId, item.itemId, () => ({ completed, awaitedUntil: null }));
          if (completed === "merged") merged.push(item);
        }
        if (merged.length === 0 || paused !== null) return;
        yield* tellLead(
          project,
          { _tag: "Merged", items: merged.map(({ itemId, title }) => ({ itemId, title })) },
          mergedText(merged, { asked: yield* askedLast(leadId), startsAtOnce: settings.newThreads === "start" }),
        );
      });

      /** Has a thread repair what is wrong with its pull request, or tells the lead that it can't. */
      const repair = Effect.fnUntraced(function* (project: ProjectState, { itemId }: ProjectThread) {
        const { projectId, settings } = project;
        const workspace = yield* store.workspace;
        const item = workspace.projects.get(projectId)?.threads.find((other) => other.itemId === itemId);
        const thread = workspace.threads.get(item?.threadId ?? "");
        if (item?.report == null || thread === undefined || isAtWork(thread) || item.held !== null) return;
        const { report: last } = item;
        if (last.outcome !== "review" && last.outcome !== "stuck") return;
        const now = yield* Clock.currentTimeMillis;
        if (now - Date.parse(last.at) < repairDelay) return;
        const known = yield* pullRequestOf(thread);
        const trouble = known === null ? undefined : troubleOf(known);
        if (trouble === undefined) return;
        if (trouble === "none") {
          const fixes = settledFixes(item.fixes);
          if (fixes.length === item.fixes.length && last.outcome === "review") return;
          yield* change(projectId, itemId, () => ({ fixes, report: { ...last, outcome: "review" } }));
          return;
        }
        if (!settings.autoFix || last.outcome === "stuck") return;
        if (answerTo(item.fixes, trouble)._tag === "Leave") return;
        // What is known may be older than what the thread pushed.
        const read = yield* pullRequests.refresh(thread.cwd).pipe(Effect.orElseSucceed(() => null));
        const current = read?.pullRequest == null ? undefined : troubleOf(read.pullRequest);
        if (current === undefined || current === "none") return;
        const answer = answerTo(item.fixes, current);
        if (answer._tag === "Leave") return;
        if (answer._tag === "GiveUp") {
          yield* change(projectId, itemId, () => ({ report: { ...last, outcome: "stuck" }, awaitedUntil: iso(now) }));
          return;
        }
        if (roomIn(yield* store.workspace, project) === 0) return;
        const { fix } = answer;
        yield* change(projectId, itemId, ({ fixes }) => ({
          fixes: [...fixes.filter(({ action }) => action !== fix.action), fix],
        }));
        yield* gitActions
          .send({ threadId: thread.threadId, action: fix.action })
          .pipe(
            Effect.catch((err) => Effect.logWarning(`${fix.action} not sent to ${thread.threadId}: ${reasonOf(err)}`)),
          );
      });

      const setUsageLine = ({ settings: { usageLine } }: ProjectState, threadId: string) =>
        usageLine === null ? Effect.void : usageStops.set(threadId, { lines: [usageLine], resume: true });

      const startThread = Effect.fnUntraced(function* (projectId: string, item: ProjectThread) {
        const { itemId, repositoryId, title, text, doneWhen } = item;
        const { repositories } = yield* store.workspace;
        const repository = repositories.get(repositoryId);
        if (repository === undefined || repository.removed) {
          return yield* fail(projectId, itemId, serverMessages()("project.repositoryGone"));
        }
        yield* Effect.gen(function* () {
          const { path } = yield* worktrees.createWorktree(repository.cwd, { title, newest: true });
          const discard = Effect.ignore(worktrees.discardWorktree(path));
          // That takes a while, in which the user may have changed their mind.
          const workspace = yield* store.workspace;
          const project = workspace.projects.get(projectId);
          const isWanted = project?.threads.some((other) => other.itemId === itemId && other.stage === "waiting");
          if (project === undefined || project.paused !== null || isWanted !== true) return yield* discard;
          const lead = workspace.threads.get(project.leadId);
          const { provider, model, effort } = item.model ?? project.settings.threadModel;
          const { threadId } = yield* providers
            .startThread({
              provider,
              cwd: path,
              model: model ?? undefined,
              effort: effort ?? undefined,
              // It must not do what the lead would have to ask for.
              permissionModeLimit: lead === undefined ? undefined : permissionModeOf(workspace, lead),
              title,
              project: { projectId, role: "member", itemId },
              initialMessage: {
                text,
                fromThread: project.leadId,
                project: { _tag: "Request", doneWhen },
                forAgent: requestText(item),
              },
            })
            .pipe(Effect.tapError(() => discard));
          yield* setUsageLine(project, threadId);
          const until = iso((yield* Clock.currentTimeMillis) + WAIT_MILLIS);
          yield* change(projectId, itemId, ({ awaitedUntil }) =>
            awaitedUntil === null ? null : { awaitedUntil: until },
          );
        }).pipe(Effect.catch((err) => fail(projectId, itemId, reasonOf(err))));
      });

      const goOn = Effect.fnUntraced(function* ({ projectId, leadId }: ProjectState, item: ProjectThread) {
        const { itemId, threadId, held } = item;
        if (threadId === null || held === null) return;
        yield* change(projectId, itemId, () => ({ held: null }));
        const sent =
          held._tag === "Message"
            ? providers.steerTurn(threadId, { text: held.text, fromThread: leadId })
            : providers.steerTurn(threadId, {
                text: "",
                project: { _tag: "Resumed" },
                forAgent: resumedText("member"),
              });
        yield* sent.pipe(Effect.catch((err) => fail(projectId, itemId, reasonOf(err))));
      });

      const putToWork = Effect.fnUntraced(function* (projectId: string) {
        // One by one, as each takes some of the room.
        while (true) {
          const workspace = yield* store.workspace;
          const project = workspace.projects.get(projectId);
          const next = project === undefined ? undefined : nextToWork(workspace, project)[0];
          if (project === undefined || next === undefined) return;
          yield* next.held !== null ? goOn(project, next) : startThread(projectId, next);
        }
      });

      const tellActionsSettled = Effect.fnUntraced(function* (project: ProjectState) {
        const { projectId, leadId, actions } = project;
        const settled = actions.filter((proposal) => proposal.decision !== null && !proposal.notified);
        if (settled.length === 0) return;
        const actionIds = settled.map(({ actionId }) => actionId);
        yield* store.append({ _tag: "ProjectActionsNotified", projectId, actionIds });
        yield* tellLead(
          project,
          {
            _tag: "ActionsSettled",
            actions: settled.map(({ actionId, summary, decision, outcome }) => ({
              actionId,
              summary,
              decision: decision!,
              ok: outcome === null ? null : outcome._tag === "Succeeded",
            })),
          },
          actionsSettledText(settled, yield* askedLast(leadId)),
        );
      });

      const tellApprovalsNeeded = Effect.fnUntraced(function* (project: ProjectState) {
        if (project.settings.memberApprovals !== "lead") return;
        const workspace = yield* store.workspace;
        const notified = new Set(project.notifiedApprovals);
        const pending = memberPendingApprovals(workspace, project).filter(
          ({ approval, classified }) => classified.kind !== "form" && !notified.has(approval.requestId),
        );
        if (pending.length === 0) return;
        yield* store.append({
          _tag: "ProjectApprovalsNotified",
          projectId: project.projectId,
          requestIds: pending.map(({ approval }) => approval.requestId),
        });
        yield* tellLead(
          project,
          {
            _tag: "ApprovalsNeeded",
            items: pending.map(({ item, approval }) => ({
              itemId: item.itemId,
              title: item.title,
              requestId: approval.requestId,
              tool: approval.toolName,
            })),
          },
          approvalsNeededText(
            pending.map(({ item, approval, classified }) => ({
              itemId: item.itemId,
              title: item.title,
              requestId: approval.requestId,
              tool: approval.toolName,
              reason: approval.reason ?? approval.elicitation?.message ?? null,
              input: approval.inputJson,
              isQuestion: classified.kind === "question",
            })),
            yield* askedLast(project.leadId),
          ),
        );
      });

      const runTimers = Effect.fnUntraced(function* (project: ProjectState) {
        const now = yield* Clock.currentTimeMillis;
        for (const { timerId, at, note } of project.timers) {
          if (Date.parse(at) > now) continue;
          yield* store.append({ _tag: "ProjectTimerCleared", projectId: project.projectId, timerId });
          yield* tellLead(project, { _tag: "Timer", note }, timerText(note, yield* askedLast(project.leadId)));
        }
      });

      /** Pauses the project once one of its threads was stopped by a usage limit, until none is. */
      const followUsage = Effect.fnUntraced(function* (projectId: string) {
        const workspace = yield* store.workspace;
        const project = workspace.projects.get(projectId);
        if (project === undefined || project.paused === "user") return;
        const threadIds = [project.leadId, ...project.threads.flatMap(({ threadId }) => threadId ?? [])];
        if (project.usageResume !== null) {
          const toSync = threadIds.filter((threadId) => {
            const stop = workspace.threads.get(threadId)?.usageStop;
            return stop?.reached != null && stop.resume !== project.usageResume;
          });
          yield* Effect.forEach(toSync, (threadId) => usageStops.setResume(threadId, project.usageResume!), {
            discard: true,
          });
        }
        yield* store.appendFrom(({ projects, threads }) => {
          const current = projects.get(projectId);
          if (current === undefined || current.paused === "user") return [];
          const isStopped = [current.leadId, ...current.threads.map(({ threadId }) => threadId ?? "")].some(
            (threadId) => {
              const reached = threads.get(threadId)?.usageStop?.reached;
              return reached != null && (current.settings.usageLine !== null || reached.remaining === 0);
            },
          );
          const by = isStopped ? "usage" : null;
          return by === current.paused ? [] : [{ _tag: "ProjectPaused", projectId, by }];
        });
      });

      const patrol = Effect.fnUntraced(function* (project: ProjectState) {
        const { projectId, leadId, name, goal, settings, threads: items } = project;
        const workspace = yield* store.workspace;
        const lead = workspace.threads.get(leadId);
        if (settings.patrol === "off" || lead === undefined || isAtWork(lead)) return;
        const now = yield* Clock.currentTimeMillis;
        if (now - Date.parse(project.patrol.at ?? lead.lastActiveAt) < PATROL_MILLIS[settings.patrol]) return;
        const active = [lead, ...items.flatMap(({ threadId }) => workspace.threads.get(threadId ?? "") ?? [])];
        if (active.every(({ lastActiveAt }) => now - Date.parse(lastActiveAt) > PATROL_ENDS_MILLIS)) return;
        const open = yield* Effect.forEach(items, (item) => {
          const status = projectThreadStatus(workspace, project, item);
          const thread = workspace.threads.get(item.threadId ?? "");
          return status === null || status === "completed"
            ? Effect.succeed([])
            : Effect.map(thread === undefined ? Effect.succeed(null) : pullRequestOf(thread), (pullRequest) => [
                { item, status, pullRequest },
              ]);
        });
        const facts = patrolFacts(open.flat());
        const found =
          facts === "" || facts === project.patrol.seen
            ? { seen: facts, report: null }
            : yield* providers
                .generateText({
                  provider: lead.provider,
                  model: lead.model,
                  effort: lead.effort,
                  cwd: lead.cwd,
                  prompt: patrolPrompt({ name, goal, facts, before: project.patrol.seen }),
                })
                .pipe(
                  Effect.map((answer) => ({ seen: facts, report: patrolReport(answer) })),
                  // Then it is the next look that tells of it.
                  Effect.catch((err) =>
                    Effect.as(Effect.logWarning(`Project ${projectId} not looked at: ${err.message}`), {
                      seen: project.patrol.seen,
                      report: null,
                    }),
                  ),
                );
        yield* store.append({ _tag: "ProjectPatrolled", projectId, threadId: leadId, ...found });
      });

      const follow = Effect.fn("ProjectRunner.follow")(function* (projectId: string) {
        /** With the project as the step before has left it. */
        const step = <E>(
          run: (project: ProjectState) => Effect.Effect<void, E>,
          { whilePaused = false }: { readonly whilePaused?: boolean } = {},
        ) =>
          Effect.flatMap(projectNow(projectId), (project) =>
            project === undefined || (project.paused !== null && !whilePaused) ? Effect.void : run(project),
          );
        yield* followUsage(projectId);
        yield* step(
          (project) =>
            Effect.forEach(project.threads.filter(isFollowed), (item) => report(project, item), { discard: true }),
          { whilePaused: true },
        );
        yield* step(completeMerged, { whilePaused: true });
        yield* step((project) =>
          Effect.forEach(project.threads.filter(isFollowed), (item) => repair(project, item), { discard: true }),
        );
        yield* step(tellActionsSettled);
        yield* step(tellApprovalsNeeded);
        yield* step(tellResults);
        yield* step(runTimers);
        yield* putToWork(projectId);
        yield* step(patrol);
      });

      const wanted = new Set<string>();
      const looking = new Set<string>();
      const look = (projectId: string): Effect.Effect<void> =>
        Effect.suspend(() => {
          wanted.add(projectId);
          if (looking.has(projectId)) return Effect.void;
          looking.add(projectId);
          return Effect.whileLoop({
            while: () => {
              const goesOn = wanted.delete(projectId);
              if (!goesOn) looking.delete(projectId);
              return goesOn;
            },
            body: () =>
              follow(projectId).pipe(
                Effect.catchCause((cause) => Effect.logWarning(`Could not look at the project ${projectId}`, cause)),
              ),
            step: () => {},
          }).pipe(Effect.forkIn(scope), Effect.asVoid);
        });
      const lookAt = (projectIds: (workspace: WorkspaceState) => Iterable<string>) =>
        Effect.flatMap(store.workspace, (workspace) => Effect.forEach(projectIds(workspace), look, { discard: true }));

      const events = store.live.pipe(Stream.filter(({ event }) => TELLING.has(event._tag)));
      yield* Stream.merge(
        Stream.map(events, ({ event }) => event),
        pullRequests.updates,
      ).pipe(
        Stream.runForEach((event) => lookAt((workspace) => concerned(workspace, event))),
        Effect.forkScoped({ startImmediately: true }),
      );
      const lookAtAll = lookAt(({ projects }) => projects.keys());
      yield* Stream.tick(LOOK_EVERY).pipe(
        Stream.runForEach(() => lookAtAll),
        Effect.forkScoped,
      );
      const lookAnew = Effect.suspend(() => {
        unmerged = new WeakMap();
        return lookAtAll;
      });

      return ProjectRunner.of({ look, lookAnew });
    }),
  );
}
