import { Clock, Context, Effect, Layer, Schema } from "effect";
import {
  type AppEvent,
  checksState,
  type Decision,
  type DeclaredOutcome,
  type GitAction,
  isAtWork,
  type ModelChoice,
  type ProjectAction,
  type ProjectRole,
  type ProjectState,
  type ProjectThread,
  projectOf,
  projectThreadOf,
  projectThreadStatus,
  type ProjectThreadStatus,
  ProviderEffortLevels,
  type PullRequest,
  repositoryName,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import { Git } from "../git/Git";
import { GitActionService } from "../git/GitActionService";
import { GitService } from "../git/GitService";
import { PullRequestService } from "../git/PullRequestService";
import { ProviderService } from "../providers/ProviderService";
import { EventStore } from "../store/EventStore";
import { repositoriesOf } from "./projectInstructions";
import { memoTitled, ProjectMemos } from "./ProjectMemos";
import { ProjectRunner } from "./ProjectRunner";
import { memberPendingApprovals, WAIT_MILLIS } from "./projectRules";
import { ProjectService } from "./ProjectService";

/** Why a tool did nothing, in words for the agent. */
export class ToolRefused extends Schema.TaggedError<ToolRefused>()("ToolRefused", { message: Schema.String }) {}

const refuse = (message: string) => new ToolRefused({ message });

const MAX_PROPOSED = 10;
const MAX_TIMERS = 10;
const MAX_WAIT_MILLIS = 14 * 24 * 60 * 60 * 1000;
const MAX_FILES = 100;

export interface NewThread {
  readonly repository: string;
  readonly title: string;
  readonly request: string;
  readonly doneWhen: string;
  readonly model?: ModelChoice | undefined;
}

export interface ProposedActionInput {
  readonly summary: string;
  readonly reason: string;
  readonly action: ProjectAction;
}

const statuses: Readonly<Record<ProjectThreadStatus, string>> = {
  needsYou: "waits for the user",
  review: "ready to be looked at",
  working: "at work",
  waiting: "waits until fewer threads are at work",
  proposed: "proposed; the user has not started it",
  completed: "completed",
};

const checks = { none: "none", pending: "running", passed: "passed", failed: "failed" };

const pullRequestLine = (pullRequest: PullRequest): string =>
  `Pull request: #${pullRequest.number} ${pullRequest.url}, ${pullRequest.isDraft ? "draft" : pullRequest.state}, checks ${checks[checksState(pullRequest)]}, merge ${pullRequest.mergeState}`;

const errorText = (err: { readonly _tag: string; readonly message?: string }): string =>
  err.message && err.message.trim() !== "" ? err.message : err._tag;

/**
 * What the agents of a project can do in it, with the tools of `McpHttp.ts`. High-impact actions (merges, pushes,
 * destructive removals, project policy/settings changes) go through `proposeActions` so the user approves before the
 * server executes them. Every answer is text for the agent.
 */
export class ProjectAgents extends Context.Service<
  ProjectAgents,
  {
    /** What the thread is to a project; undefined for one of the user's own. */
    roleOf(threadId: string): Effect.Effect<ProjectRole | undefined>;
    status(threadId: string): Effect.Effect<string, ToolRefused>;
    propose(
      threadId: string,
      input: { readonly threads: ReadonlyArray<NewThread>; readonly next: string },
    ): Effect.Effect<string, ToolRefused>;
    /** Starts proposed threads. Only once the user said so, unless the project starts them at once. */
    start(threadId: string, itemIds: ReadonlyArray<string>): Effect.Effect<string, ToolRefused>;
    message(
      threadId: string,
      input: {
        readonly itemId: string;
        readonly text: string;
        readonly next: string;
        readonly steer?: boolean | undefined;
      },
    ): Effect.Effect<string, ToolRefused>;
    read(threadId: string, itemId: string, last: number): Effect.Effect<string, ToolRefused>;
    stop(threadId: string, itemId: string): Effect.Effect<string, ToolRefused>;
    decline(threadId: string, itemId: string): Effect.Effect<string, ToolRefused>;
    complete(threadId: string, itemId: string, completed: boolean): Effect.Effect<string, ToolRefused>;
    clearWaits(threadId: string, timerIds?: ReadonlyArray<string>): Effect.Effect<string, ToolRefused>;
    runGitAction(
      threadId: string,
      input: { readonly itemId: string; readonly action: GitAction; readonly next: string },
    ): Effect.Effect<string, ToolRefused>;
    refreshPullRequest(threadId: string, itemId: string): Effect.Effect<string, ToolRefused>;
    waitUntil(
      threadId: string,
      input: { readonly minutes: number; readonly note: string },
    ): Effect.Effect<string, ToolRefused>;
    proposeActions(
      threadId: string,
      input: { readonly actions: ReadonlyArray<ProposedActionInput>; readonly next: string },
    ): Effect.Effect<string, ToolRefused>;
    pauseProject(threadId: string): Effect.Effect<string, ToolRefused>;
    resumeProject(threadId: string): Effect.Effect<string, ToolRefused>;
    listMemberApprovals(threadId: string): Effect.Effect<string, ToolRefused>;
    answerMemberQuestion(
      threadId: string,
      input: {
        readonly itemId: string;
        readonly requestId: string;
        readonly answers: Readonly<Record<string, string>>;
      },
    ): Effect.Effect<string, ToolRefused>;
    respondToMemberApproval(
      threadId: string,
      input: {
        readonly itemId: string;
        readonly requestId: string;
        readonly decision: Decision;
        readonly reason?: string | undefined;
      },
    ): Effect.Effect<string, ToolRefused>;
    /** What the agent of a thread says of its work as it ends its turn. */
    finish(
      threadId: string,
      input: { readonly outcome: DeclaredOutcome; readonly summary: string },
    ): Effect.Effect<string, ToolRefused>;
    listMemos(threadId: string): Effect.Effect<string, ToolRefused>;
    readMemo(threadId: string, title: string): Effect.Effect<string, ToolRefused>;
    /** Writes a new memo, or all of one that is there. */
    writeMemo(threadId: string, title: string, text: string): Effect.Effect<string, ToolRefused>;
    /** Replaces a part of a memo, which must be in it once. */
    editMemo(
      threadId: string,
      title: string,
      edit: { readonly from: string; readonly to: string },
    ): Effect.Effect<string, ToolRefused>;
    deleteMemo(threadId: string, title: string): Effect.Effect<string, ToolRefused>;
  }
>()("hiramake/server/projects/ProjectAgents") {
  static readonly layer = Layer.effect(
    ProjectAgents,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* GitService;
      const commits = yield* Git;
      const gitActions = yield* GitActionService;
      const pullRequests = yield* PullRequestService;
      const providers = yield* ProviderService;
      const memos = yield* ProjectMemos;
      const projects = yield* ProjectService;
      const runner = yield* ProjectRunner;

      const roleOf = (threadId: string) =>
        Effect.map(store.workspace, (workspace) => {
          const thread = workspace.threads.get(threadId);
          return thread === undefined || projectOf(workspace, thread) === undefined ? undefined : thread.project?.role;
        });

      /** The thread and its project, as long as it is what may use the tool. */
      const as = Effect.fnUntraced(function* (threadId: string, role?: ProjectRole) {
        const workspace = yield* store.workspace;
        const thread = workspace.threads.get(threadId);
        const project = thread === undefined ? undefined : projectOf(workspace, thread);
        if (thread === undefined || project === undefined) return yield* refuse("This thread is not in a project");
        if (role !== undefined && thread.project?.role !== role) {
          return yield* refuse(
            role === "lead" ? "Only the lead of the project can do this" : "Not for the project's lead",
          );
        }
        return { workspace, thread, project };
      });

      const itemOf = ({ threads }: ProjectState, itemId: string) => {
        const item = threads.find((other) => other.itemId === itemId);
        return item === undefined
          ? Effect.fail(refuse(`Thread not found: ${itemId}. \`project_status\` has the ids`))
          : Effect.succeed(item);
      };

      const startedMemberOf = Effect.fnUntraced(function* (
        workspace: WorkspaceState,
        project: ProjectState,
        itemId: string,
      ) {
        const item = yield* itemOf(project, itemId);
        const to = workspace.threads.get(item.threadId ?? "");
        if (to === undefined) return yield* refuse(`This thread has not started, or is gone: ${item.title}`);
        return { item, to };
      });

      /** Whether the user wrote any of the messages of the running turn. */
      const isAskedByUser = Effect.fnUntraced(function* ({ threadId, activeTurnId }: ThreadState) {
        return (yield* store.threadEvents(threadId, 0)).some(
          ({ event }) =>
            (event._tag === "TurnStarted" || event._tag === "TurnSteered") &&
            event.turnId === activeTurnId &&
            [event.project, event.report, event.usage, event.fromThread].every((other) => other === undefined),
        );
      });

      const checkModelChoice = (choice: ModelChoice) =>
        choice.effort !== null && !ProviderEffortLevels[choice.provider].includes(choice.effort)
          ? Effect.fail(refuse(`Effort "${choice.effort}" is not supported by ${choice.provider}`))
          : Effect.succeed({
              provider: choice.provider,
              model: choice.model?.trim() || null,
              effort: choice.effort,
            });

      const linesOf = Effect.fnUntraced(function* (
        workspace: WorkspaceState,
        project: ProjectState,
        item: ProjectThread,
      ) {
        const thread = workspace.threads.get(item.threadId ?? "");
        const status = projectThreadStatus(workspace, project, item);
        const repository = workspace.repositories.get(item.repositoryId);
        const known =
          thread === undefined ? null : yield* pullRequests.peek(thread.cwd).pipe(Effect.orElseSucceed(() => null));
        return [
          `Status: ${status === null ? "declined by the user" : statuses[status]}`,
          repository === undefined ? null : `Repository: ${repositoryName(repository)}`,
          thread === undefined ? null : `Worktree: ${thread.cwd}`,
          known?.pullRequest == null ? null : pullRequestLine(known.pullRequest),
          `Done when: ${item.doneWhen}`,
        ].filter((line) => line !== null);
      });

      const status = Effect.fn("ProjectAgents.status")(function* (threadId: string) {
        const { workspace, project } = yield* as(threadId, "lead");
        const { goal, instructions, settings, paused, threads, timers, actions, memos } = project;
        const listed = yield* Effect.forEach(threads, (item) =>
          Effect.map(
            linesOf(workspace, project, item),
            (lines) =>
              `<thread id="${item.itemId}" title=${JSON.stringify(item.title)}>\n${lines.join("\n")}\n</thread>`,
          ),
        );
        const pendingActions = actions.filter((action) => action.decision === null);
        const pendingApprovals = memberPendingApprovals(workspace, project);
        return [
          `Goal: ${goal || "(none written)"}`,
          `Instructions:\n${instructions || "(none written)"}`,
          `Repositories:\n${repositoriesOf(workspace, project)
            .map((repository) => `- ${repositoryName(repository)}: ${repository.cwd}`)
            .join("\n")}`,
          `New threads: ${settings.newThreads === "start" ? "start at once" : "the user starts them"}. At most ${settings.maxRunning} work at the same time. Member approvals: ${settings.memberApprovals === "lead" ? "delegated to you (lead)" : "the user decides"}.`,
          ...(paused === null ? [] : ["The project is paused. Nothing starts until the user has it go on."]),
          `Threads:\n${listed.join("\n") || "(none yet)"}`,
          ...(pendingActions.length === 0
            ? []
            : [
                `Pending actions waiting for user approval:\n${pendingActions
                  .map(({ actionId, summary }) => `- ${actionId}: ${summary}`)
                  .join("\n")}`,
              ]),
          ...(pendingApprovals.length === 0
            ? []
            : [
                `Member approvals waiting (${pendingApprovals.length}):\n${pendingApprovals
                  .map(
                    ({ item, approval, classified }) =>
                      `- ${item.itemId} (${item.title}) [${classified.kind}] ${approval.toolName} (requestId: ${approval.requestId})`,
                  )
                  .join("\n")}`,
              ]),
          ...(timers.length === 0
            ? []
            : [`You wake at:\n${timers.map(({ timerId, at, note }) => `- ${timerId} at ${at}: ${note}`).join("\n")}`]),
          `Memos: ${memos.map(({ title }) => JSON.stringify(title)).join(", ") || "(none yet)"}`,
        ].join("\n\n");
      });

      const waiting = Effect.map(Clock.currentTimeMillis, (now) => new Date(now + WAIT_MILLIS).toISOString());

      const propose = Effect.fn("ProjectAgents.propose")(function* (
        threadId: string,
        { threads, next }: Parameters<ProjectAgents["Service"]["propose"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "lead");
        const { projectId } = project;
        if (threads.length === 0) return yield* refuse("Name at least one thread");
        if (threads.length > MAX_PROPOSED) return yield* refuse(`At most ${MAX_PROPOSED} threads at a time`);
        const repositories = repositoriesOf(workspace, project);
        const items = yield* Effect.forEach(
          threads,
          Effect.fnUntraced(function* ({ repository: named, title, request, doneWhen, model }) {
            const repository = repositories.find((other) => repositoryName(other) === named || other.cwd === named);
            if (repository === undefined) {
              const known = repositories.map((other) => JSON.stringify(repositoryName(other))).join(", ");
              return yield* refuse(`Repository not found in this project: ${named}. There is: ${known || "none"}`);
            }
            const checked = model === undefined ? undefined : yield* checkModelChoice(model);
            return {
              itemId: crypto.randomUUID().slice(0, 8),
              repositoryId: repository.repositoryId,
              title: title.trim(),
              text: request.trim(),
              doneWhen: doneWhen.trim(),
              ...(checked === undefined ? {} : { model: checked }),
            };
          }),
        );
        yield* store.append({
          _tag: "ProjectThreadsProposed",
          projectId,
          threadId,
          turnId: thread.activeTurnId ?? crypto.randomUUID(),
          note: next.trim(),
          items,
        });
        const names = items.map(({ itemId, title }) => `- ${itemId}: ${title}`).join("\n");
        if (project.settings.newThreads === "propose") {
          return `Proposed. The user sees them next to a button that starts them:\n${names}\n\nEnd your turn now. You are woken once those that the user starts are done.`;
        }
        yield* startItems(
          projectId,
          items.map(({ itemId }) => itemId),
        );
        return `They start now, as this project is set to:\n${names}\n\nEnd your turn once you have nothing else to do. You are woken once they are done.`;
      });

      const startItems = Effect.fnUntraced(function* (projectId: string, itemIds: ReadonlyArray<string>) {
        const awaitedUntil = yield* waiting;
        yield* store.appendFrom(({ projects }) =>
          (projects.get(projectId)?.threads ?? [])
            .filter(({ itemId, stage }) => itemIds.includes(itemId) && stage === "proposed")
            .map(({ itemId }) => ({
              _tag: "ProjectThreadChanged",
              projectId,
              itemId,
              change: { stage: "waiting", awaitedUntil },
            })),
        );
        yield* runner.look(projectId);
      });

      const start = Effect.fn("ProjectAgents.start")(function* (threadId: string, itemIds: ReadonlyArray<string>) {
        const { project, thread } = yield* as(threadId, "lead");
        const items = yield* Effect.forEach(itemIds, (itemId) => itemOf(project, itemId));
        const other = items.find(({ stage }) => stage !== "proposed");
        if (other !== undefined) return yield* refuse(`Not waiting to be started: ${other.itemId} (${other.title})`);
        if (project.settings.newThreads === "propose" && !(yield* isAskedByUser(thread))) {
          return yield* refuse(
            "In this project the user starts the threads, and this turn is not one that they asked for. They can start it with its button",
          );
        }
        yield* startItems(project.projectId, itemIds);
        return "They start now, as far as there is room. End your turn once you have nothing else to do. You are woken once they are done.";
      });

      const message = Effect.fn("ProjectAgents.message")(function* (
        threadId: string,
        { itemId, text, next, steer = false }: Parameters<ProjectAgents["Service"]["message"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "lead");
        const { item, to } = yield* startedMemberOf(workspace, project, itemId);
        if (workspace.worktrees.get(to.worktreeId ?? "")?.removed === true) {
          return yield* refuse(`The worktree of this thread was removed: ${item.title}. Propose a new one instead`);
        }
        const awaitedUntil = yield* waiting;
        if (steer && isAtWork(to)) {
          yield* providers
            .steerTurn(to.threadId, { text: text.trim(), fromThread: threadId })
            .pipe(Effect.mapError((err) => refuse(errorText(err))));
          yield* store.append({
            _tag: "ProjectThreadChanged",
            projectId: project.projectId,
            itemId,
            change: {
              batch: thread.activeTurnId ?? item.batch,
              note: next.trim(),
              awaitedUntil,
              completed: null,
            },
          });
          return "Sent directly to the running turn. End your turn once you have nothing else to do. You are woken once it is done.";
        }
        yield* store.appendFrom(({ projects }): ReadonlyArray<AppEvent> => {
          const now = projects.get(project.projectId)?.threads.find((other) => other.itemId === itemId);
          if (now === undefined) return [];
          const earlier = now.held?._tag === "Message" ? [now.held.text] : [];
          return [
            {
              _tag: "ProjectThreadChanged",
              projectId: project.projectId,
              itemId,
              change: {
                held: { _tag: "Message", text: [...earlier, text.trim()].join("\n\n") },
                batch: thread.activeTurnId ?? now.batch,
                note: next.trim(),
                awaitedUntil,
                completed: null,
              },
            },
          ];
        });
        yield* runner.look(project.projectId);
        return "It gets the message once it is not at work and there is room. End your turn once you have nothing else to do. You are woken once it is done.";
      });

      const read = Effect.fn("ProjectAgents.read")(function* (threadId: string, itemId: string, last: number) {
        const { workspace, project } = yield* as(threadId, "lead");
        const item = yield* itemOf(project, itemId);
        const facts = (yield* linesOf(workspace, project, item)).join("\n");
        const thread = workspace.threads.get(item.threadId ?? "");
        if (thread === undefined) return `# ${item.title}\n\n${facts}\n\nThe request:\n${item.text}`;
        const said = (yield* store.threadEvents(thread.threadId, 0)).flatMap(({ event, at }) =>
          event._tag === "MessageCompleted" && event.parentToolUseId === undefined && event.text.trim() !== ""
            ? [`<said at="${at}">\n${event.text}\n</said>`]
            : [],
        );
        const changes = yield* git.getBranchChanges(thread.cwd).pipe(Effect.orElseSucceed(() => null));
        const start =
          changes === null
            ? undefined
            : yield* commits.mergeBase(thread.cwd, changes.baseBranch).pipe(Effect.orElseSucceed(() => undefined));
        const files = (changes?.files ?? [])
          .slice(0, MAX_FILES)
          .map(({ path, kind, additions, deletions }) => `${kind} ${path} (+${additions ?? 0} -${deletions ?? 0})`);
        return [
          `# ${item.title}`,
          facts,
          changes === null
            ? "What it changed can't be told."
            : changes.totalFiles === 0
              ? "It has changed no file."
              : `Changed since it left ${changes.baseBranch} (${changes.totalFiles} files). \`git -C ${JSON.stringify(thread.cwd)} diff ${start ?? changes.baseBranch}\` shows how; files that were never added to git are not in it.\n${files.join("\n")}`,
          ...(said.length === 0 ? ["It has said nothing yet."] : said.slice(-Math.max(1, last))),
        ].join("\n\n");
      });

      const stop = Effect.fn("ProjectAgents.stop")(function* (threadId: string, itemId: string) {
        const { workspace, project } = yield* as(threadId, "lead");
        const { item, to } = yield* startedMemberOf(workspace, project, itemId);
        if (!isAtWork(to)) return `Thread "${item.title}" is not currently working.`;
        yield* Effect.forEach([...to.delegates, to.threadId], (id) => Effect.ignore(providers.interrupt(id)), {
          discard: true,
        });
        return `Stopped "${item.title}".`;
      });

      const decline = Effect.fn("ProjectAgents.decline")(function* (threadId: string, itemId: string) {
        const { project } = yield* as(threadId, "lead");
        const item = yield* itemOf(project, itemId);
        if (item.threadId !== null) {
          return yield* refuse(`Thread "${item.title}" has already started and cannot be declined.`);
        }
        if (item.stage === "declined") return `Thread "${item.title}" is already declined.`;
        yield* projects.declineThread(project.projectId, itemId).pipe(Effect.mapError((err) => refuse(errorText(err))));
        return `Declined proposed thread "${item.title}".`;
      });

      const complete = Effect.fn("ProjectAgents.complete")(function* (
        threadId: string,
        itemId: string,
        completed: boolean,
      ) {
        const { project } = yield* as(threadId, "lead");
        const item = yield* itemOf(project, itemId);
        if (item.stage !== "started") {
          return yield* refuse(`Thread "${item.title}" has not started yet.`);
        }
        yield* projects
          .completeThread(project.projectId, itemId, completed)
          .pipe(Effect.mapError((err) => refuse(errorText(err))));
        return completed ? `Marked "${item.title}" as completed.` : `Reopened "${item.title}".`;
      });

      const clearWaits = Effect.fn("ProjectAgents.clearWaits")(function* (
        threadId: string,
        timerIds?: ReadonlyArray<string>,
      ) {
        const { project } = yield* as(threadId, "lead");
        if (timerIds !== undefined && timerIds.length > 0) {
          const valid = project.timers.filter(({ timerId }) => timerIds.includes(timerId));
          if (valid.length === 0) return yield* refuse("None of those timer IDs are active.");
          yield* store.appendFrom(() =>
            valid.map(({ timerId }) => ({
              _tag: "ProjectTimerCleared" as const,
              projectId: project.projectId,
              timerId,
            })),
          );
          return `Cleared ${valid.length} timer(s).`;
        }
        yield* projects.clearWaits(project.projectId).pipe(Effect.mapError((err) => refuse(errorText(err))));
        return "Cleared all active timers and thread waits.";
      });

      const runGitAction = Effect.fn("ProjectAgents.runGitAction")(function* (
        threadId: string,
        { itemId, action, next }: Parameters<ProjectAgents["Service"]["runGitAction"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "lead");
        const { item, to } = yield* startedMemberOf(workspace, project, itemId);
        if (workspace.worktrees.get(to.worktreeId ?? "")?.removed === true) {
          return yield* refuse(`The worktree of this thread was removed: ${item.title}.`);
        }
        if ((action === "commitAndPush" || action === "createPullRequest") && !(yield* isAskedByUser(thread))) {
          const kind = action === "commitAndPush" ? "commit_and_push" : "create_pull_request";
          return yield* refuse(
            `Running \`${action}\` pushes to a remote, and this turn was not requested by the user. Propose \`${kind}\` with \`propose_actions\` instead so the user can approve it.`,
          );
        }
        yield* gitActions
          .send({ threadId: to.threadId, action })
          .pipe(Effect.mapError((err) => refuse(errorText(err))));
        const awaitedUntil = yield* waiting;
        yield* store.append({
          _tag: "ProjectThreadChanged",
          projectId: project.projectId,
          itemId,
          change: {
            batch: thread.activeTurnId ?? item.batch,
            note: next.trim(),
            awaitedUntil,
            completed: null,
          },
        });
        return `Sent git action \`${action}\` to "${item.title}". End your turn once you have nothing else to do. You are woken once it is done.`;
      });

      const refreshPullRequest = Effect.fn("ProjectAgents.refreshPullRequest")(function* (
        threadId: string,
        itemId: string,
      ) {
        const { workspace, project } = yield* as(threadId, "lead");
        const { item, to } = yield* startedMemberOf(workspace, project, itemId);
        const refreshed = yield* pullRequests.refresh(to.cwd).pipe(Effect.mapError((err) => refuse(errorText(err))));
        if (refreshed.pullRequest === null) {
          return refreshed.problem !== null
            ? `Could not read pull request for "${item.title}": ${refreshed.problem}`
            : `No pull request found for "${item.title}".`;
        }
        return `${item.title}\n${pullRequestLine(refreshed.pullRequest)}`;
      });

      const waitUntil = Effect.fn("ProjectAgents.waitUntil")(function* (
        threadId: string,
        { minutes, note }: Parameters<ProjectAgents["Service"]["waitUntil"]>[1],
      ) {
        const { project } = yield* as(threadId, "lead");
        const millis = minutes * 60_000;
        if (millis < 60_000 || millis > MAX_WAIT_MILLIS) return yield* refuse("Between a minute and 14 days");
        if (project.timers.length >= MAX_TIMERS) return yield* refuse(`At most ${MAX_TIMERS} at a time`);
        const at = new Date((yield* Clock.currentTimeMillis) + millis).toISOString();
        yield* store.append({
          _tag: "ProjectTimerSet",
          projectId: project.projectId,
          timer: { timerId: crypto.randomUUID().slice(0, 8), at, note: note.trim() },
        });
        return `You are woken at ${at}. Don't wait for that: end your turn once you have nothing else to do.`;
      });

      const validateAction = Effect.fnUntraced(function* (
        workspace: WorkspaceState,
        project: ProjectState,
        action: ProjectAction,
      ): Effect.fn.Return<ProjectAction, ToolRefused> {
        switch (action._tag) {
          case "MergeIntoBase":
          case "MergeFromBase":
          case "PushBranch":
          case "CommitAndPush":
          case "CreatePullRequest":
          case "MergePullRequest":
          case "CancelAutoMerge":
          case "MarkPullRequestReady":
          case "RerunFailedChecks":
          case "RemoveWorktree":
          case "DeleteThread":
          case "RewindThread": {
            yield* startedMemberOf(workspace, project, action.itemId);
            return action;
          }
          case "UpdateProject": {
            const { patch, appendInstructions } = action;
            if (patch.settings?.threadModel !== undefined) {
              yield* checkModelChoice(patch.settings.threadModel);
            }
            if (patch.repositoryIds !== undefined) {
              const allRepos = [...workspace.repositories.values()].filter((repo) => !repo.removed);
              const resolved = yield* Effect.forEach(
                patch.repositoryIds,
                Effect.fnUntraced(function* (named) {
                  const found = allRepos.find(
                    (repo) => repo.repositoryId === named || repositoryName(repo) === named || repo.cwd === named,
                  );
                  if (found === undefined) return yield* refuse(`Repository not found: ${named}`);
                  return found.repositoryId;
                }),
              );
              return {
                _tag: "UpdateProject",
                patch: { ...patch, repositoryIds: resolved },
                ...(appendInstructions === undefined ? {} : { appendInstructions }),
              };
            }
            return action;
          }
          case "PauseProject":
          case "ResumeProject":
          case "DeleteProject":
            return action;
          case "AddRepository": {
            if (action.path.trim() === "") return yield* refuse("Repository path cannot be empty");
            return { ...action, path: action.path.trim() };
          }
        }
      });

      const proposeActions = Effect.fn("ProjectAgents.proposeActions")(function* (
        threadId: string,
        { actions, next }: Parameters<ProjectAgents["Service"]["proposeActions"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "lead");
        if (actions.length === 0) return yield* refuse("Propose at least one action");
        if (actions.length > MAX_PROPOSED) return yield* refuse(`At most ${MAX_PROPOSED} actions at a time`);
        const prepared = yield* Effect.forEach(actions, (entry) =>
          Effect.map(validateAction(workspace, project, entry.action), (validated) => ({
            actionId: crypto.randomUUID().slice(0, 8),
            summary: entry.summary.trim(),
            reason: entry.reason.trim(),
            action: validated,
          })),
        );
        yield* store.append({
          _tag: "ProjectActionsProposed",
          projectId: project.projectId,
          threadId,
          turnId: thread.activeTurnId ?? crypto.randomUUID(),
          note: next.trim(),
          actions: prepared,
        });
        const lines = prepared.map(({ actionId, summary }) => `- ${actionId}: ${summary}`).join("\n");
        return `Proposed for user approval:\n${lines}\n\nEnd your turn once you have nothing else to do. You will be woken with the outcome once the user approves or declines.`;
      });

      const pauseProject = Effect.fn("ProjectAgents.pauseProject")(function* (threadId: string) {
        const { project, thread } = yield* as(threadId, "lead");
        if (!(yield* isAskedByUser(thread))) {
          return yield* refuse(
            "This turn was not requested by the user. Propose `pause_project` via `propose_actions` instead so the user can approve it.",
          );
        }
        yield* projects.pause(project.projectId).pipe(Effect.mapError((err) => refuse(errorText(err))));
        return "Project paused.";
      });

      const resumeProject = Effect.fn("ProjectAgents.resumeProject")(function* (threadId: string) {
        const { project, thread } = yield* as(threadId, "lead");
        if (!(yield* isAskedByUser(thread))) {
          return yield* refuse(
            "This turn was not requested by the user. Propose `resume_project` via `propose_actions` instead so the user can approve it.",
          );
        }
        yield* projects.resume(project.projectId).pipe(Effect.mapError((err) => refuse(errorText(err))));
        return "Project resumed.";
      });

      const listMemberApprovals = Effect.fn("ProjectAgents.listMemberApprovals")(function* (threadId: string) {
        const { workspace, project } = yield* as(threadId, "lead");
        const pending = memberPendingApprovals(workspace, project);
        if (pending.length === 0) return "No member threads are waiting for approval or answers.";
        return pending
          .map(({ item, approval, classified }) =>
            [
              `<request itemId="${item.itemId}" title=${JSON.stringify(item.title)} requestId="${approval.requestId}" kind="${classified.kind}" tool=${JSON.stringify(approval.toolName)}>`,
              ...(approval.reason ? [`Reason: ${approval.reason}`] : []),
              ...(approval.elicitation
                ? [`Server: ${approval.elicitation.server}\nMessage: ${approval.elicitation.message}`]
                : []),
              approval.inputJson,
              `</request>`,
            ].join("\n"),
          )
          .join("\n\n");
      });

      const findPendingMemberApproval = Effect.fnUntraced(function* (
        workspace: WorkspaceState,
        project: ProjectState,
        itemId: string,
        requestId: string,
      ) {
        yield* itemOf(project, itemId);
        const found = memberPendingApprovals(workspace, project).find(
          (entry) => entry.item.itemId === itemId && entry.approval.requestId === requestId,
        );
        if (found === undefined) {
          return yield* refuse(
            `Approval request "${requestId}" is no longer pending on thread "${itemId}". Call \`list_member_approvals\` to check.`,
          );
        }
        return found;
      });

      const answerMemberQuestion = Effect.fn("ProjectAgents.answerMemberQuestion")(function* (
        threadId: string,
        { itemId, requestId, answers }: Parameters<ProjectAgents["Service"]["answerMemberQuestion"]>[1],
      ) {
        const { workspace, project } = yield* as(threadId, "lead");
        const { askerThreadId, classified } = yield* findPendingMemberApproval(workspace, project, itemId, requestId);
        if (classified.kind !== "question") {
          return yield* refuse(
            "This request is not a question. Use `respond_to_member_approval` for tool approvals, or ask the user for forms.",
          );
        }
        const questions = classified.questions.map(({ question }) => question);
        const missing = questions.filter((question) => answers[question] === undefined);
        const unknown = Object.keys(answers).filter((question) => !questions.includes(question));
        if (missing.length > 0 || unknown.length > 0) {
          return yield* refuse(`Answer each of these questions by exact text: ${JSON.stringify(questions)}`);
        }
        yield* providers
          .respondToApproval(askerThreadId, requestId, { decision: "allow", answers })
          .pipe(Effect.mapError((err) => refuse(errorText(err))));
        return "Answered the member thread's question.";
      });

      const respondToMemberApproval = Effect.fn("ProjectAgents.respondToMemberApproval")(function* (
        threadId: string,
        { itemId, requestId, decision, reason }: Parameters<ProjectAgents["Service"]["respondToMemberApproval"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "lead");
        const delegated = project.settings.memberApprovals === "lead";
        if (!delegated && !(yield* isAskedByUser(thread))) {
          return yield* refuse(
            'Member approvals are decided by the user in this project, and this turn was not requested by the user. Ask the user to approve it (it is shown in this conversation), or propose enabling `member_approvals: "lead"` via `propose_actions`.',
          );
        }
        const { item, askerThreadId, classified } = yield* findPendingMemberApproval(
          workspace,
          project,
          itemId,
          requestId,
        );
        if (classified.kind === "question") {
          return yield* refuse("This is a question, not a tool approval. Use `answer_member_question` instead.");
        }
        if (classified.kind === "form") {
          return yield* refuse(
            "This request requires the user to fill in a form or open a URL in hiramake. Ask the user to handle it directly.",
          );
        }
        yield* providers
          .respondToApproval(askerThreadId, requestId, {
            decision,
            ...(reason !== undefined && reason.trim() !== "" ? { message: reason.trim() } : {}),
          })
          .pipe(Effect.mapError((err) => refuse(errorText(err))));
        return `${decision === "allow" ? "Approved" : "Denied"} the request on "${item.title}".`;
      });

      const finish = Effect.fn("ProjectAgents.finish")(function* (
        threadId: string,
        { outcome, summary }: Parameters<ProjectAgents["Service"]["finish"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "member");
        const item = projectThreadOf(workspace, thread);
        if (item === undefined) return yield* refuse("The project does not have this thread any more");
        yield* store.append({
          _tag: "ProjectThreadChanged",
          projectId: project.projectId,
          itemId: item.itemId,
          change: { declared: { outcome, text: summary.trim() } },
        });
        if (outcome !== "done") return "Noted. End your turn now.";
        const changes = yield* git.getBranchChanges(thread.cwd).pipe(Effect.orElseSucceed(() => null));
        return changes === null || changes.totalFiles === 0
          ? "Noted. End your turn now."
          : `Noted, but there are changes in ${changes.totalFiles} files here, so the user will be asked to look at them. Undo what is not meant to stay, and call this again if anything else is to be said. Otherwise end your turn now.`;
      });

      const listMemos = Effect.fn("ProjectAgents.listMemos")(function* (threadId: string) {
        const { project, workspace } = yield* as(threadId);
        const lines = project.memos.map(({ title, updatedAt, updatedBy }) => {
          const writer =
            updatedBy === null ? "the user" : (workspace.threads.get(updatedBy)?.title ?? "a deleted thread");
          return `- ${JSON.stringify(title)}: last changed ${updatedAt} by ${writer}`;
        });
        return lines.join("\n") || "There are no memos yet.";
      });

      const memoOf = Effect.fnUntraced(function* (threadId: string, title: string) {
        const { project } = yield* as(threadId);
        const memo = memoTitled(project, title);
        if (memo === undefined) return yield* refuse(`Memo not found: ${title}. \`list_memos\` has the titles`);
        const [newest] = yield* memos
          .versions(project.projectId, memo.memoId)
          .pipe(Effect.mapError(() => refuse(`Memo not found: ${title}`)));
        return { project, memo, text: newest.text };
      });

      const explainSave = Effect.mapError((err: Effect.Error<ReturnType<ProjectMemos["Service"]["save"]>>) =>
        refuse(
          err._tag === "InvalidProject"
            ? err.message
            : err._tag === "ProjectMemoChanged"
              ? "Another agent has just changed this memo. Read it again and go by what it says now"
              : "The memo or the project is gone",
        ),
      );

      const readMemo = Effect.fn("ProjectAgents.readMemo")(function* (threadId: string, title: string) {
        return (yield* memoOf(threadId, title)).text || "(empty)";
      });

      const writeMemo = Effect.fn("ProjectAgents.writeMemo")(function* (threadId: string, title: string, text: string) {
        const { project } = yield* as(threadId);
        const known = memoTitled(project, title);
        yield* memos
          .save(project.projectId, {
            memoId: known?.memoId,
            title: known?.title ?? title,
            text,
            base: known?.version,
            by: threadId,
          })
          .pipe(explainSave);
        return known === undefined ? "Written." : "Written in place of what it said before.";
      });

      const editMemo = Effect.fn("ProjectAgents.editMemo")(function* (
        threadId: string,
        title: string,
        { from, to }: { readonly from: string; readonly to: string },
      ) {
        const { project, memo, text } = yield* memoOf(threadId, title);
        const parts = text.split(from);
        if (from === "" || parts.length < 2) return yield* refuse("The memo does not have this text. Read it again");
        if (parts.length > 2)
          return yield* refuse("The memo has this text more than once. Give more of what is around it");
        yield* memos
          .save(project.projectId, { ...memo, text: parts.join(to), base: memo.version, by: threadId })
          .pipe(explainSave);
        return "Changed.";
      });

      const deleteMemo = Effect.fn("ProjectAgents.deleteMemo")(function* (threadId: string, title: string) {
        const { project } = yield* as(threadId, "lead");
        const memo = memoTitled(project, title);
        if (memo === undefined) return yield* refuse(`Memo not found: ${title}. \`list_memos\` has the titles`);
        yield* memos.delete(project.projectId, memo.memoId).pipe(Effect.mapError((err) => refuse(errorText(err))));
        return `Deleted memo "${memo.title}".`;
      });

      return ProjectAgents.of({
        roleOf,
        status,
        propose,
        start,
        message,
        read,
        stop,
        decline,
        complete,
        clearWaits,
        runGitAction,
        refreshPullRequest,
        waitUntil,
        proposeActions,
        pauseProject,
        resumeProject,
        listMemberApprovals,
        answerMemberQuestion,
        respondToMemberApproval,
        finish,
        listMemos,
        readMemo,
        writeMemo,
        editMemo,
        deleteMemo,
      });
    }),
  );
}
