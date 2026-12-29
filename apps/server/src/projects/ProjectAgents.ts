import { Clock, Context, Effect, Layer, Schema } from "effect";
import {
  type AppEvent,
  checksState,
  type DeclaredOutcome,
  type ProjectRole,
  type ProjectState,
  type ProjectThread,
  projectOf,
  projectThreadOf,
  projectThreadStatus,
  type ProjectThreadStatus,
  type PullRequest,
  repositoryName,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import { Git } from "../git/Git";
import { GitService } from "../git/GitService";
import { PullRequestService } from "../git/PullRequestService";
import { EventStore } from "../store/EventStore";
import { repositoriesOf } from "./projectInstructions";
import { memoTitled, ProjectMemos } from "./ProjectMemos";
import { ProjectRunner } from "./ProjectRunner";
import { WAIT_MILLIS } from "./projectRules";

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

/**
 * What the agents of a project can do in it, with the tools of `McpHttp.ts`. What is up to the user is not here: to
 * approve, to merge, and to change the instructions. Every answer is text for the agent.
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
      input: { readonly itemId: string; readonly text: string; readonly next: string },
    ): Effect.Effect<string, ToolRefused>;
    read(threadId: string, itemId: string, last: number): Effect.Effect<string, ToolRefused>;
    waitUntil(
      threadId: string,
      input: { readonly minutes: number; readonly note: string },
    ): Effect.Effect<string, ToolRefused>;
    suggestInstructions(threadId: string, text: string): Effect.Effect<string, ToolRefused>;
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
  }
>()("hiramake/server/projects/ProjectAgents") {
  static readonly layer = Layer.effect(
    ProjectAgents,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* GitService;
      const commits = yield* Git;
      const pullRequests = yield* PullRequestService;
      const memos = yield* ProjectMemos;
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

      /** Whether the user wrote any of the messages of the running turn. */
      const isAskedByUser = Effect.fnUntraced(function* ({ threadId, activeTurnId }: ThreadState) {
        return (yield* store.threadEvents(threadId, 0)).some(
          ({ event }) =>
            (event._tag === "TurnStarted" || event._tag === "TurnSteered") &&
            event.turnId === activeTurnId &&
            [event.project, event.report, event.usage, event.fromThread].every((other) => other === undefined),
        );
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
        const { goal, instructions, settings, paused, threads, timers, memos } = project;
        const listed = yield* Effect.forEach(threads, (item) =>
          Effect.map(
            linesOf(workspace, project, item),
            (lines) =>
              `<thread id="${item.itemId}" title=${JSON.stringify(item.title)}>\n${lines.join("\n")}\n</thread>`,
          ),
        );
        return [
          `Goal: ${goal || "(none written)"}`,
          `Instructions:\n${instructions || "(none written)"}`,
          `Repositories:\n${repositoriesOf(workspace, project)
            .map((repository) => `- ${repositoryName(repository)}: ${repository.cwd}`)
            .join("\n")}`,
          `New threads: ${settings.newThreads === "start" ? "start at once" : "the user starts them"}. At most ${settings.maxRunning} work at the same time.`,
          ...(paused === null ? [] : ["The project is paused. Nothing starts until the user has it go on."]),
          `Threads:\n${listed.join("\n") || "(none yet)"}`,
          ...(timers.length === 0
            ? []
            : [`You wake at:\n${timers.map(({ at, note }) => `- ${at}: ${note}`).join("\n")}`]),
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
          Effect.fnUntraced(function* ({ repository: named, title, request, doneWhen }) {
            const repository = repositories.find((other) => repositoryName(other) === named || other.cwd === named);
            if (repository === undefined) {
              const known = repositories.map((other) => JSON.stringify(repositoryName(other))).join(", ");
              return yield* refuse(`Repository not found in this project: ${named}. There is: ${known || "none"}`);
            }
            return {
              itemId: crypto.randomUUID().slice(0, 8),
              repositoryId: repository.repositoryId,
              title: title.trim(),
              text: request.trim(),
              doneWhen: doneWhen.trim(),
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
        { itemId, text, next }: Parameters<ProjectAgents["Service"]["message"]>[1],
      ) {
        const { workspace, project, thread } = yield* as(threadId, "lead");
        const item = yield* itemOf(project, itemId);
        const to = workspace.threads.get(item.threadId ?? "");
        if (to === undefined) return yield* refuse(`This thread has not started, or is gone: ${item.title}`);
        if (workspace.worktrees.get(to.worktreeId ?? "")?.removed === true) {
          return yield* refuse(`The worktree of this thread was removed: ${item.title}. Propose a new one instead`);
        }
        const awaitedUntil = yield* waiting;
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
          timer: { timerId: crypto.randomUUID(), at, note: note.trim() },
        });
        return `You are woken at ${at}. Don't wait for that: end your turn once you have nothing else to do.`;
      });

      const suggestInstructions = Effect.fn("ProjectAgents.suggestInstructions")(function* (
        threadId: string,
        text: string,
      ) {
        const { project, thread } = yield* as(threadId, "lead");
        yield* store.append({
          _tag: "InstructionsSuggested",
          projectId: project.projectId,
          threadId,
          turnId: thread.activeTurnId ?? "",
          suggestionId: crypto.randomUUID(),
          text: text.trim(),
        });
        return "The user sees it with buttons to add or decline it. If they add it, all agents of the project are told.";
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

      return ProjectAgents.of({
        roleOf,
        status,
        propose,
        start,
        message,
        read,
        waitUntil,
        suggestInstructions,
        finish,
        listMemos,
        readMemo,
        writeMemo,
        editMemo,
      });
    }),
  );
}
