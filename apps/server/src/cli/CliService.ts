import { Context, Duration, Effect, Layer, Option, Schedule, Schema } from "effect";
import {
  type AppEvent,
  type Decision,
  type EffortLevel,
  formatModelMention,
  type GitAction,
  type ModelMention,
  normalizeCwd,
  orderedProjects,
  orderedRepositories,
  parseTerminalMentions,
  type PendingApproval,
  placeAt,
  projectOf,
  type ProjectState,
  projectThreadStatus,
  repositoryName,
  type RepositoryState,
  type ProviderKind,
  ProviderKinds,
  type ThreadState,
  unquotedText,
  type UsageStop,
  type WorkspaceState,
  type WorktreeState,
  type WorktreeUse,
} from "@hiramake/protocol";
import {
  type Caller,
  type CliActivity,
  type CliListedWorktree,
  type CliMessage,
  type CliModels,
  type CliProgress,
  type CliProject,
  type CliRepository,
  type CliRequest,
  type CliStatus,
  type CliTerminal,
  type CliThread,
  type CliUsage,
  type CliWorktree,
  CommandFailed,
  type CreatedWorktree,
  type Delegated,
  type GitActionTarget,
  MAX_WAIT_SECONDS,
} from "@hiramake/protocol/cli";
import { Git } from "../git/Git";
import { GitActionService } from "../git/GitActionService";
import { serverMessages } from "../host/ServerLanguage";
import { TerminalService } from "../host/TerminalService";
import { RepositoryService } from "../repositories/RepositoryService";
import { WorktreeService } from "../repositories/WorktreeService";
import { findWritable, permissionModeOf, ProviderService, type SendError } from "../providers/ProviderService";
import { whyUnsent } from "../providers/unsent";
import { UsageService } from "../providers/UsageService";
import { leftAt, UsageStops } from "../providers/UsageStops";
import { EventStore } from "../store/EventStore";
import { isFreer, mcpMode } from "./permissionModes";
import { makeStartOnce } from "./startOnce";
import { activityOf } from "./threadActivity";

interface NewThread {
  readonly text: string;
  readonly provider?: ProviderKind | undefined;
  readonly model?: string | undefined;
  readonly effort?: EffortLevel | undefined;
}

/** How often the agents may hand work to each other on one message of the user's, or they could go on forever. */
const MAX_DELEGATIONS = 10;

/** What a folder has to be like for each git action (`canRunGitAction`). */
const GIT_ACTION_NEEDS: Record<GitAction, string> = {
  commit: "uncommitted changes, and no unresolved conflicts",
  commitAndPush:
    "uncommitted changes, no unresolved conflicts, and a remote whose branch has no commits that are missing here",
  createPullRequest:
    "a worktree with changes that its base branch lacks, no unresolved conflicts, no open pull request yet, and a remote whose branch has no commits that are missing here",
  resolveConflicts: "unresolved conflicts, or a worktree whose branch has commits that its base branch lacks",
  fixChecks:
    "an open pull request on GitHub with a failed check, no unresolved conflicts, and no commits on the remote's branch that are missing here",
  addressReview:
    "an open pull request on GitHub with a review to address, no unresolved conflicts, and no commits on the remote's branch that are missing here",
};

/** Why a worktree is not for an agent to remove. */
const NOT_REMOVED: Record<WorktreeUse, string> = {
  atWork:
    "Cannot remove a worktree with a thread that is at work, has messages waiting, or was stopped to save the user's plan",
  changes: "Cannot remove a worktree with uncommitted changes or commits that are not merged",
  threads: "Cannot remove a worktree that has threads, unless something was committed in it and all of that is merged",
};

type ServiceError =
  | SendError
  | Effect.Error<ReturnType<GitActionService["Service"]["send"]>>
  | Effect.Error<ReturnType<GitActionService["Service"]["start"]>>
  | Effect.Error<ReturnType<RepositoryService["Service"]["addRepository"]>>
  | Effect.Error<ReturnType<WorktreeService["Service"]["createWorktree"]>>
  | Effect.Error<ReturnType<WorktreeService["Service"]["discardWorktree"]>>;

const reasonOf = (err: ServiceError): string => {
  switch (err._tag) {
    case "RepositoryNotFound":
    case "InvalidRepositoryPath":
      return `Repository not found: ${err.cwd}`;
    case "RepositoryNeedsGit":
      return err.outerRepository === null
        ? `Not a Git repository: ${err.cwd}`
        : `Not the root of a Git repository: ${err.cwd}. The root is ${err.outerRepository}`;
    case "NotAGitRepository":
      return `Not a Git repository: ${err.cwd}`;
    case "WorktreeNotFound":
      return `Worktree not found: ${err.path}`;
    case "WorktreeInUse":
      return `${NOT_REMOVED[err.use]}: ${err.path}`;
    case "ThreadNotFound":
      return `Thread not found: ${err.threadId}`;
    case "ThreadArchived":
      return `Cannot send to a thread whose worktree was removed: ${err.threadId}`;
    case "TurnInProgress":
      return `Thread is already running: ${err.threadId}`;
    case "AttachmentNotFound":
      return `Attachment not found: ${err.id}`;
    case "ProviderUnavailable": {
      const name = err.provider === "claude" ? "Claude Code" : "Antigravity CLI";
      return `${name} is not installed`;
    }
    case "WorktreeTeardownFailed":
      return [
        `The repository's teardown command failed, so the worktree was not removed: ${err.path}`,
        err.message,
        err.output.trim(),
      ]
        .filter((line) => line !== "")
        .join("\n");
    case "GitActionUnavailable":
      return `Nothing to do for \`${err.action}\` in ${err.path} as it is now. It needs ${GIT_ACTION_NEEDS[err.action]}. Tell the user`;
    case "GitCommandFailed":
    case "RepositorySetupFailed":
    case "WorktreeCreationFailed":
    case "WorktreeRemovalFailed":
      return err.message;
  }
};

const isMessage = (event: AppEvent) => event._tag === "TurnStarted" || event._tag === "TurnSteered";

/** Whether `event` is a message that the user (or an app acting for them) wrote. */
const isUserMessage = (event: AppEvent): event is Extract<AppEvent, { readonly _tag: "TurnStarted" | "TurnSteered" }> =>
  isMessage(event) &&
  event.fromThread === undefined &&
  event.report === undefined &&
  event.usage === undefined &&
  event.project === undefined;

/** Whether the user points at the terminal in a message that they wrote themself, outside of what it quotes. */
const pointsAtTerminal = (event: AppEvent, name: string): boolean =>
  isMessage(event) &&
  [event.fromThread, event.fromApp, event.report, event.usage, event.gitAction, event.project].every(
    (other) => other === undefined,
  ) &&
  parseTerminalMentions(unquotedText(event.text)).includes(name);

const failed = (message: string) => new CommandFailed({ message });
const explained = Effect.mapError((err: ServiceError) => failed(reasonOf(err)));

const toRepository = (repository: RepositoryState): CliRepository => ({
  name: repositoryName(repository),
  path: repository.cwd,
  branch: repository.branch,
});

const repositoryNameOf = (workspace: WorkspaceState, { repositoryId }: ThreadState): string | null => {
  const repository = workspace.repositories.get(repositoryId ?? "");
  return repository === undefined ? null : repositoryName(repository);
};

const toProject = (workspace: WorkspaceState, project: ProjectState): CliProject => {
  const nameOf = (repositoryId: string) => {
    const repository = workspace.repositories.get(repositoryId);
    return repository === undefined ? null : repositoryName(repository);
  };
  return {
    name: project.name,
    goal: project.goal,
    paused: project.paused !== null,
    repositories: project.repositoryIds.flatMap((id) => nameOf(id) ?? []),
    lead: project.leadId,
    threads: project.threads.flatMap((item) => {
      const status = projectThreadStatus(workspace, project, item);
      const { threadId, title, repositoryId } = item;
      return status === null ? [] : [{ id: threadId, title, status, repository: nameOf(repositoryId) }];
    }),
  };
};

const toThread = (workspace: WorkspaceState, thread: ThreadState): CliThread => ({
  id: thread.threadId,
  title: thread.title,
  repository: repositoryNameOf(workspace, thread),
  project: projectOf(workspace, thread)?.name ?? null,
  provider: thread.provider,
  model: thread.model,
  status: thread.pendingApprovals.length > 0 ? "waiting" : thread.status,
  path: thread.cwd,
  queuedMessages: thread.queuedMessages.length,
  lastActiveAt: thread.lastActiveAt,
});

/** A repository's own folder, without a `worktree`, or one of its worktrees. */
const toWorktree = (
  workspace: WorkspaceState,
  repository: RepositoryState,
  worktree: WorktreeState | null,
): CliWorktree => ({
  path: worktree?.path ?? repository.cwd,
  branch: (worktree ?? repository).branch,
  repository: repositoryName(repository),
  main: worktree === null,
  setup: worktree?.setup?.status ?? null,
  threads: [...workspace.threads.values()].filter(
    (thread) => thread.repositoryId === repository.repositoryId && thread.worktreeId === (worktree?.worktreeId ?? null),
  ).length,
});

const Questions = Schema.fromJsonString(
  Schema.Struct({
    questions: Schema.NonEmptyArray(
      Schema.Struct({
        question: Schema.String,
        options: Schema.optional(
          Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) })),
        ),
        multiSelect: Schema.optional(Schema.Boolean),
      }),
    ),
  }),
);
const decodeQuestions = Schema.decodeUnknownOption(Questions);

const Command = Schema.fromJsonString(Schema.Struct({ command: Schema.String }));
const decodeCommand = Schema.decodeUnknownOption(Command);

/** More than a dialog of another app has room for. What is cut off says so, as the user decides by it. */
const MAX_SHOWN_CHARS = 2_000;

const shown = (text: string): string =>
  text.length <= MAX_SHOWN_CHARS
    ? text
    : `${text.slice(0, MAX_SHOWN_CHARS).toWellFormed()}\n${serverMessages()("mcp.approvalCut", { count: text.length - MAX_SHOWN_CHARS })}`;

/** A request for the user alone. `parts` are what they decide by. */
const toApproval = (id: string, tool: string, parts: ReadonlyArray<string | null>): CliRequest => {
  const tr = serverMessages();
  return {
    _tag: "Approval",
    id,
    tool,
    prompt: {
      message: parts.filter((part) => part !== null).join("\n\n"),
      field: tr("mcp.approvalField"),
      allow: tr("mcp.approvalAllow"),
      deny: tr("mcp.approvalDeny"),
    },
  };
};

const toRequest = (
  thread: ThreadState,
  { requestId: id, toolName: tool, inputJson, reason, elicitation }: PendingApproval,
): CliRequest => {
  const tr = serverMessages();
  const title = thread.title ?? tr("mcp.untitledThread");
  if (elicitation !== undefined) {
    const { server, message, fields, url } = elicitation;
    if (fields.length > 0 || url !== null) return { _tag: "Form", id };
    return toApproval(id, tool, [tr("mcp.elicitationMessage", { title, server }), shown(message)]);
  }
  const asked = decodeQuestions(inputJson);
  if (Option.isSome(asked)) {
    const questions = asked.value.questions.map(({ question, options = [], multiSelect = false }) => ({
      question,
      options,
      multiSelect,
    }));
    return { _tag: "Question", id, questions };
  }
  const input = Option.match(decodeCommand(inputJson), { onNone: () => inputJson, onSome: ({ command }) => command });
  return toApproval(id, tool, [tr("mcp.approvalMessage", { title, tool }), reason, shown(input)]);
};

/**
 * What `hrmk` can do, and for whom. The user may do all of it, and so may an agent whose turn the user asked for. In a
 * turn that another agent asked for, an agent can only look: otherwise agents could keep each other going, and start
 * ever more of them, with no user in between.
 *
 * An agent in another app (`hrmk mcp`) calls for the user, who asked for it there. It may do what the user may, but its
 * threads run in the mode that the settings have for them, and it gets no say in one that is freer.
 */
export class CliService extends Context.Service<
  CliService,
  {
    status(caller: Caller): Effect.Effect<CliStatus, CommandFailed>;
    readonly listRepositories: Effect.Effect<ReadonlyArray<CliRepository>>;
    addRepository(caller: Caller, path: string): Effect.Effect<CliRepository, CommandFailed>;
    readonly listProjects: Effect.Effect<ReadonlyArray<CliProject>>;
    readonly listModels: Effect.Effect<ReadonlyArray<CliModels>>;
    /** The repository's own folder first. */
    listWorktrees(caller: Caller, repository?: string): Effect.Effect<ReadonlyArray<CliListedWorktree>, CommandFailed>;
    createWorktree(
      caller: Caller,
      input: {
        readonly repository?: string | undefined;
        readonly branch?: string | undefined;
        readonly title?: string | undefined;
        readonly thread?: NewThread | undefined;
        readonly key?: string | undefined;
      },
    ): Effect.Effect<CreatedWorktree, CommandFailed>;
    /** Only one that nothing was done in, or whose work is all merged and that no thread is at work in. */
    discardWorktree(caller: Caller, path: string): Effect.Effect<{ path: string }, CommandFailed>;
    /** The newest first. Another app gets those of all repositories if it names none. */
    listThreads(caller: Caller, repository?: string): Effect.Effect<ReadonlyArray<CliThread>, CommandFailed>;
    startThread(
      caller: Caller,
      input: NewThread & { readonly path?: string | undefined; readonly key?: string | undefined },
    ): Effect.Effect<{ threadId: string; path: string }, CommandFailed>;
    /**
     * Has the model do a part of the work in a thread that is shown in the caller's, and report to the caller. It works
     * in the caller's folder, or with `worktree` in a new one that starts from what is checked out there.
     */
    delegate(
      caller: Caller,
      input: {
        readonly to: ModelMention;
        readonly title: string;
        readonly text: string;
        readonly effort?: EffortLevel | undefined;
        readonly worktree?: boolean | undefined;
      },
    ): Effect.Effect<Delegated, CommandFailed>;
    /** Ends the turn of a thread, and for an agent only that of one that works for it. False if none ran. */
    stopThread(caller: Caller, threadId: string): Effect.Effect<{ stopped: boolean }, CommandFailed>;
    /** With `steer` the running turn gets it at once, if there is one. */
    sendMessage(
      caller: Caller,
      threadId: string,
      message: { readonly text: string; readonly steer?: boolean | undefined },
    ): Effect.Effect<{ thread: CliThread }, CommandFailed>;
    /** Has an agent carry out a git action with the prompt of the user's settings. */
    runGitAction(
      caller: Caller,
      input: { readonly action: GitAction; readonly target: GitActionTarget; readonly key?: string | undefined },
    ): Effect.Effect<{ threadId: string; path: string }, CommandFailed>;
    /** What is used of the user's plan with `provider`, or with the caller's agent; in a terminal, with every agent. */
    usage(caller: Caller, provider?: ProviderKind): Effect.Effect<CliUsage, CommandFailed>;
    /** Has the caller's own thread stop before the user's plan is used up, in place of any stop it had. */
    setUsageStop(caller: Caller, stop: Pick<UsageStop, "lines" | "resume">): Effect.Effect<CliUsage, CommandFailed>;
    clearUsageStop(caller: Caller): Effect.Effect<CliUsage, CommandFailed>;
    readThread(
      threadId: string,
      input: { readonly last: number; readonly activity: boolean },
    ): Effect.Effect<
      { thread: CliThread; messages: ReadonlyArray<CliMessage>; activity: CliActivity | null },
      CommandFailed
    >;
    /**
     * The last lines of a terminal in the folder of the caller's thread, which the user has pointed at in that thread.
     * There may be anything on the others, such as a password.
     */
    readTerminal(caller: Caller, name: string, last: number): Effect.Effect<CliTerminal, CommandFailed>;
    /** Where the thread is once it has come to rest or waits for an answer, or after `seconds`. */
    waitThread(caller: Caller, threadId: string, seconds: number): Effect.Effect<CliProgress, CommandFailed>;
    /** `answers` are by the text of each question. */
    answerQuestion(
      caller: Caller,
      threadId: string,
      requestId: string,
      answers: Readonly<Record<string, string>>,
    ): Effect.Effect<void, CommandFailed>;
    /** Passes on what the user decided in the other app. */
    answerApproval(
      caller: Caller,
      threadId: string,
      requestId: string,
      decision: Decision,
    ): Effect.Effect<void, CommandFailed>;
  }
>()("hiramake/server/CliService") {
  static readonly layer = Layer.effect(
    CliService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const gitActions = yield* GitActionService;
      const providers = yield* ProviderService;
      const repositories = yield* RepositoryService;
      const worktrees = yield* WorktreeService;
      const terminals = yield* TerminalService;
      const usageService = yield* UsageService;
      const usageStops = yield* UsageStops;
      const createOnce = yield* makeStartOnce<CreatedWorktree>();
      const startOnce = yield* makeStartOnce<{ threadId: string; path: string }>();
      const actOnce = yield* makeStartOnce<{ threadId: string; path: string }>();

      const findThread = (workspace: WorkspaceState, threadId: string) => {
        const thread = workspace.threads.get(threadId);
        return thread === undefined ? Effect.fail(failed(`Thread not found: ${threadId}`)) : Effect.succeed(thread);
      };

      /** The repository and worktree the caller is in. Nothing if they were removed. */
      const placeOf = Effect.fnUntraced(function* (workspace: WorkspaceState, caller: Caller) {
        // It says where with each request.
        if (caller._tag === "App") return undefined;
        const cwd = caller._tag === "Terminal" ? caller.cwd : (yield* findThread(workspace, caller.threadId)).cwd;
        return placeAt(workspace, cwd);
      });

      /** The repository of that name or folder, or the caller's own. */
      const findRepository = Effect.fnUntraced(function* (
        workspace: WorkspaceState,
        caller: Caller,
        named: string | undefined,
      ) {
        if (named === undefined) {
          const place = yield* placeOf(workspace, caller);
          return (
            place?.repository ??
            (yield* failed(
              caller._tag === "App" ? "Specify a repository" : "Not in a repository's folder. Specify --repo",
            ))
          );
        }
        const at = placeAt(workspace, named);
        if (at !== undefined) return at.repository;
        const [repository, ...others] = orderedRepositories(workspace).filter(
          (other) => repositoryName(other) === named,
        );
        if (repository === undefined) return yield* failed(`Repository not found: ${named}`);
        if (others.length === 0) return repository;
        const paths = [repository, ...others].map(({ cwd }) => cwd).join(", ");
        return yield* failed(`Multiple repositories named "${named}". Specify a path: ${paths}`);
      });

      /**
       * What the thread's agent works on: the last message to it, and what came after that. A delegate's report only has it
       * go on, and so does what the server says of the user's plan or that a project goes on.
       */
      const sinceMessage = (threadId: string) =>
        Effect.map(store.threadEvents(threadId, 0), (events) => {
          const start = events.findLastIndex(
            ({ event }) =>
              isMessage(event) &&
              event.report === undefined &&
              event.usage === undefined &&
              event.project?._tag !== "Resumed",
          );
          return events.slice(Math.max(start, 0)).map(({ event }) => event);
        });

      const askedBy = (threadId: string) =>
        Effect.map(sinceMessage(threadId), ([message]) =>
          message !== undefined && isMessage(message) ? (message.fromThread ?? null) : null,
        );

      /** The caller's thread, if it is one, once it is known that the user asked for what it does. */
      const askedByUser = Effect.fnUntraced(function* (
        caller: Caller,
        { allowLead = false }: { readonly allowLead?: boolean } = {},
      ) {
        if (caller._tag !== "Thread") return null;
        const thread = yield* findThread(yield* store.workspace, caller.threadId);
        if (!allowLead && thread.project?.role === "lead") {
          return yield* failed(
            "You lead a project, where this is not done with `hrmk`. Use the tools of the `hiramake` MCP server, such as `propose_threads` and `message_thread`. Where the project stops to save some of the user's plan is in its settings, which only the user changes",
          );
        }
        const events = yield* store.threadEvents(caller.threadId, 0);
        const start = events.findLastIndex(
          ({ event }) =>
            isMessage(event) &&
            event.report === undefined &&
            event.usage === undefined &&
            event.project?._tag !== "Resumed",
        );
        const message = start < 0 ? undefined : events[start]!.event;
        if (message !== undefined && isMessage(message)) {
          if (message.fromThread !== undefined) {
            return yield* failed(
              `This turn was requested by the agent of another thread (${message.fromThread}), not by the user, so creating, sending, and removing are not allowed. Tell the user if needed`,
            );
          }
          if (
            message.project !== undefined &&
            !events.some(({ event }) => isUserMessage(event) && event.turnId === message.turnId)
          ) {
            return yield* failed(
              "This turn was started by hiramake, not by the user, so creating, sending, and removing are not allowed. Tell the user if needed",
            );
          }
        }
        return thread;
      });

      /** The app's name. An agent in a thread must not answer for the user, nor needs to wait: it gets a message. */
      const onlyForApps = (caller: Caller) =>
        caller._tag === "App"
          ? Effect.succeed(caller.name)
          : Effect.fail(failed("Only for agents in other apps, over MCP"));

      /** Fails for an app if the thread may do more without asking than those it starts. */
      const checkMode = (workspace: WorkspaceState, caller: Caller, to: ThreadState) => {
        if (caller._tag !== "App") return Effect.void;
        const limit = mcpMode(to.provider, workspace.settings.mcpPermissionMode);
        return isFreer(permissionModeOf(workspace, to), limit)
          ? Effect.fail(
              failed(
                "This thread runs in a freer permission mode than the user allows for threads used from other apps. Tell the user: they can write to it or answer it in hiramake, or change the permission mode under MCP in hiramake's settings",
              ),
            )
          : Effect.void;
      };

      /** Fails for an app if it may not have the thread's agent do something. */
      const checkWritable = Effect.fnUntraced(function* (workspace: WorkspaceState, caller: Caller, to: ThreadState) {
        yield* checkMode(workspace, caller, to);
        if (caller._tag === "App" && to.usageStop?.reached != null) {
          const reason =
            to.usageStop.reached.remaining === 0
              ? "it reached the provider's usage limit"
              : "it reached the limit that was set to save some of the user's plan";
          return yield* failed(
            `This thread is paused, as ${reason}. Only the user can have it go on, in hiramake. Tell them`,
          );
        }
      });

      const status = Effect.fn("CliService.status")(function* (caller: Caller) {
        const workspace = yield* store.workspace;
        const thread = caller._tag === "Thread" ? yield* findThread(workspace, caller.threadId) : null;
        const place = yield* placeOf(workspace, caller);
        const base =
          place?.worktree == null
            ? undefined
            : yield* git
                .baseBranch(place.repository.cwd, place.worktree.branch)
                .pipe(Effect.orElseSucceed(() => undefined));
        return {
          repository: place === undefined ? null : toRepository(place.repository),
          worktree: place === undefined ? null : toWorktree(workspace, place.repository, place.worktree),
          baseBranch: base ?? null,
          thread: thread === null ? null : toThread(workspace, thread),
          askedBy: thread === null ? null : yield* askedBy(thread.threadId),
        };
      });

      const listWorktrees = Effect.fn("CliService.listWorktrees")(function* (caller: Caller, named?: string) {
        const workspace = yield* store.workspace;
        const repository = yield* findRepository(workspace, caller, named);
        const own = [...workspace.worktrees.values()]
          .filter(({ repositoryId, removed }) => repositoryId === repository.repositoryId && !removed)
          .sort((a, b) => a.createdSeq - b.createdSeq);
        return yield* Effect.forEach(
          [null, ...own],
          Effect.fnUntraced(function* (worktree) {
            const merged = worktree !== null && (yield* worktrees.isMerged(worktree.path));
            return { ...toWorktree(workspace, repository, worktree), merged };
          }),
          // As many as `GitService` lets through.
          { concurrency: "unbounded" },
        );
      });

      const start = Effect.fnUntraced(function* (
        caller: Caller,
        from: ThreadState | null,
        cwd: string,
        thread: NewThread,
      ) {
        const { text, provider = from?.provider ?? "claude", model, effort } = thread;
        const workspace = yield* store.workspace;
        const app = caller._tag === "App" ? caller.name : undefined;
        const { threadId } = yield* providers
          .startThread({
            provider,
            cwd,
            model,
            effort,
            initialMessage: { text, fromThread: from?.threadId, fromApp: app },
            // An agent must not get around what it has to ask for by having another do it.
            permissionModeLimit: from === null ? undefined : permissionModeOf(workspace, from),
            permissionMode:
              app === undefined ? undefined : mcpMode(provider, workspace.settings.mcpPermissionMode).mode,
          })
          .pipe(explained);
        return threadId;
      });

      const newWorktree = Effect.fn("CliService.createWorktree")(function* (
        caller: Caller,
        {
          repository: named,
          branch,
          title,
          thread,
        }: Omit<Parameters<CliService["Service"]["createWorktree"]>[1], "key">,
      ) {
        const from = yield* askedByUser(caller);
        // The agent goes on in its own thread, so none in the worktree would give it a title.
        if (from !== null && title === undefined && thread === undefined) {
          return yield* failed(
            "Say what the worktree is for with --title, in a few words and in the user's language: the app lists it by that",
          );
        }
        const repository = yield* findRepository(yield* store.workspace, caller, named);
        const created = yield* worktrees
          .createWorktree(repository.cwd, { branch, title: title?.trim() })
          .pipe(explained);
        const base = yield* git.baseBranch(repository.cwd, created.branch).pipe(Effect.orElseSucceed(() => undefined));
        const threadId =
          thread === undefined
            ? null
            : yield* start(caller, from, created.path, thread).pipe(
                // Nothing was done in it yet, and whoever asked again would get a second one.
                Effect.tapError(() => Effect.ignore(worktrees.discardWorktree(created.path))),
              );
        return { path: created.path, branch: created.branch, baseBranch: base ?? null, threadId };
      });

      const createWorktree: CliService["Service"]["createWorktree"] = (caller, input) =>
        createOnce(caller, input, newWorktree(caller, input));

      const discardWorktree = Effect.fn("CliService.discardWorktree")(function* (caller: Caller, path: string) {
        yield* askedByUser(caller, { allowLead: true });
        yield* worktrees.discardWorktree(path, { merged: true }).pipe(explained);
        return { path: normalizeCwd(path) };
      });

      const listThreads = Effect.fn("CliService.listThreads")(function* (caller: Caller, named?: string) {
        const workspace = yield* store.workspace;
        const listed =
          caller._tag === "App" && named === undefined
            ? orderedRepositories(workspace)
            : [yield* findRepository(workspace, caller, named)];
        const repositoryIds = new Set(listed.map(({ repositoryId }) => repositoryId));
        return [...workspace.threads.values()]
          .filter(({ repositoryId }) => repositoryId !== null && repositoryIds.has(repositoryId))
          .sort((a, b) => b.createdSeq - a.createdSeq)
          .map((thread) => toThread(workspace, thread));
      });

      /** The repository's folder or worktree at `path`, or the caller's own. */
      const findFolder = Effect.fnUntraced(function* (workspace: WorkspaceState, caller: Caller, path?: string) {
        const place =
          path === undefined
            ? yield* placeOf(workspace, caller)
            : (placeAt(workspace, path) ??
              // It names the repository as `listRepositories` does.
              (caller._tag === "App" ? { repository: yield* findRepository(workspace, caller, path) } : undefined));
        if (place === undefined) {
          return yield* failed(`Not a repository or worktree directory: ${path ?? "current location"}`);
        }
        const worktree = "worktree" in place ? place.worktree : undefined;
        return worktree?.path ?? place.repository.cwd;
      });

      const newThread = Effect.fn("CliService.startThread")(function* (
        caller: Caller,
        { path, ...thread }: Omit<Parameters<CliService["Service"]["startThread"]>[1], "key">,
      ) {
        const from = yield* askedByUser(caller);
        const cwd = yield* findFolder(yield* store.workspace, caller, path);
        return { threadId: yield* start(caller, from, cwd, thread), path: cwd };
      });

      const startThread: CliService["Service"]["startThread"] = (caller, input) =>
        startOnce(caller, input, newThread(caller, input));

      const newGitAction = Effect.fn("CliService.runGitAction")(function* (
        caller: Caller,
        action: GitAction,
        target: GitActionTarget,
      ) {
        const fromApp = yield* onlyForApps(caller);
        const workspace = yield* store.workspace;
        if (target._tag === "Thread") {
          const { threadId } = target;
          const to = yield* findWritable(workspace, threadId).pipe(explained);
          yield* checkWritable(workspace, caller, to);
          yield* gitActions.send({ threadId, action, fromApp }).pipe(explained);
          return { threadId, path: to.cwd };
        }
        const { path: named, provider = "claude", model, effort } = target;
        const path = yield* findFolder(workspace, caller, named);
        const permissionMode = mcpMode(provider, workspace.settings.mcpPermissionMode).mode;
        const { threadId } = yield* gitActions
          .start({ path, action, provider, model, effort, fromApp, permissionMode })
          .pipe(explained);
        return { threadId, path };
      });

      const runGitAction: CliService["Service"]["runGitAction"] = (caller, input) =>
        actOnce(caller, input, newGitAction(caller, input.action, input.target));

      const checkDelegations = Effect.fnUntraced(function* (threadId: string) {
        const count = (yield* sinceMessage(threadId)).filter(({ _tag }) => _tag === "DelegateStarted").length;
        if (count < MAX_DELEGATIONS) return;
        return yield* failed(
          `Work was already handed over ${MAX_DELEGATIONS} times since the user's last message. Tell the user how far it is and ask how to go on`,
        );
      });

      /** A worktree for a delegate of `from`, which starts from what is checked out in the folder of `from`. */
      const ownWorktree = Effect.fnUntraced(function* (from: ThreadState) {
        const place = placeAt(yield* store.workspace, from.cwd);
        if (place === undefined) return yield* failed("Not inside a repository directory: no worktree can be created");
        const { path, branch } = yield* worktrees
          .createWorktree(place.repository.cwd, { from: from.cwd })
          .pipe(explained);
        return { path, branch };
      });

      /** Fails for a model that the provider does not have, if it can tell which it has. */
      const checkModel = Effect.fnUntraced(function* (to: ModelMention) {
        const { models } = yield* providers.getProviderModels(to.provider);
        if (models.length === 0 || models.some(({ id }) => id === to.model)) return;
        const known = models.map(({ id }) => formatModelMention({ provider: to.provider, model: id })).join(", ");
        return yield* failed(`Model not found: ${formatModelMention(to)}. Available: ${known}`);
      });

      const delegate = Effect.fn("CliService.delegate")(function* (
        caller: Caller,
        { to, title, text, effort, worktree = false }: Parameters<CliService["Service"]["delegate"]>[1],
      ) {
        const from = yield* askedByUser(caller);
        if (from === null) return yield* failed("Only the agent of a thread can delegate. Use `hrmk thread start`");
        if (from.delegatedBy !== null) return yield* failed("Work that was handed over to you can't be handed on");
        yield* checkDelegations(from.threadId);
        yield* checkModel(to);
        const own = worktree ? yield* ownWorktree(from) : null;
        const { threadId } = yield* providers
          .startThread({
            provider: to.provider,
            cwd: own?.path ?? from.cwd,
            model: to.model,
            effort,
            initialMessage: { text, fromThread: from.threadId },
            permissionModeLimit: permissionModeOf(yield* store.workspace, from),
            delegation: { by: from.threadId, title: title.trim() },
          })
          .pipe(
            explained,
            // Nothing was done in it yet, and whoever asked again would get a second one.
            Effect.tapError(() => (own === null ? Effect.void : Effect.ignore(worktrees.discardWorktree(own.path)))),
          );
        return { threadId, worktree: own };
      });

      const stopThread = Effect.fn("CliService.stopThread")(function* (caller: Caller, threadId: string) {
        const from = yield* askedByUser(caller);
        const thread = yield* findThread(yield* store.workspace, threadId);
        if (from !== null && thread.delegatedBy !== from.threadId) {
          return yield* failed(
            "You can only stop a thread that you handed work to with `hrmk thread delegate`. Tell the user, who can stop any thread in the app",
          );
        }
        if (thread.activeTurnId === null) return { stopped: false };
        yield* providers.interrupt(threadId).pipe(explained);
        return { stopped: true };
      });

      const sendMessage = Effect.fn("CliService.sendMessage")(function* (
        caller: Caller,
        threadId: string,
        { text, steer = false }: Parameters<CliService["Service"]["sendMessage"]>[2],
      ) {
        const from = yield* askedByUser(caller);
        if (from !== null && steer) {
          return yield* failed("Only the user can add to a turn that is running. Send it without that, and it waits");
        }
        if (from?.threadId === threadId) return yield* failed("Cannot send a message to your own thread");
        const workspace = yield* store.workspace;
        const to = yield* findWritable(workspace, threadId).pipe(explained);
        if (from !== null && isFreer(permissionModeOf(workspace, to), permissionModeOf(workspace, from))) {
          return yield* failed(
            "Cannot send to a thread running in a freer permission mode than this thread. Tell the user",
          );
        }
        yield* checkWritable(workspace, caller, to);
        if (from !== null && to.delegatedBy === from.threadId) {
          yield* checkDelegations(from.threadId);
          yield* providers.delegateAgain(to, from.threadId, text).pipe(explained);
        } else {
          const fromApp = caller._tag === "App" ? caller.name : undefined;
          const send = steer ? providers.steerTurn : providers.queueMessage;
          yield* send(threadId, { text, fromThread: from?.threadId, fromApp }).pipe(explained);
        }
        const sent = yield* store.workspace;
        return { thread: toThread(sent, yield* findThread(sent, threadId)) };
      });

      const usage = Effect.fn("CliService.usage")(function* (caller: Caller, provider?: ProviderKind) {
        const thread = caller._tag === "Thread" ? yield* findThread(yield* store.workspace, caller.threadId) : null;
        const asked = provider !== undefined ? [provider] : thread !== null ? [thread.provider] : ProviderKinds;
        const agents = yield* Effect.forEach(
          asked,
          (provider) => Effect.map(usageService.read(provider), (read) => ({ provider, ...read })),
          { concurrency: "unbounded" },
        );
        return { agents, stop: thread?.usageStop ?? null };
      });

      /** The caller's thread, whose stop the user asked to change. */
      const ownStop = Effect.fnUntraced(function* (caller: Caller) {
        const thread = yield* askedByUser(caller);
        if (thread === null) return yield* failed("Only the agent of a thread can do this, for its own thread");
        const last = (yield* store.threadEvents(thread.threadId, 0)).findLast(({ event }) => isMessage(event))?.event;
        if (last !== undefined && isMessage(last) && last.usage?._tag === "Reached") {
          return yield* failed(
            "The point at which the user wants this thread to stop is reached, and only they can change that now. Finish up and end your turn",
          );
        }
        return thread;
      });

      const setUsageStop = Effect.fn("CliService.setUsageStop")(function* (
        caller: Caller,
        stop: Pick<UsageStop, "lines" | "resume">,
      ) {
        const { threadId, provider, model } = yield* ownStop(caller);
        if (new Set(stop.lines.map(({ window }) => window)).size < stop.lines.length) {
          return yield* failed("Give one percentage for each window");
        }
        const { windows, error } = yield* usageService.read(provider, { watched: true });
        for (const line of stop.lines) {
          const name = line.window === "fiveHour" ? "5-hour" : "weekly";
          const left = leftAt(line, model, windows);
          if (left === undefined) {
            const why = error ?? "The user may pay by use, or their plan has no such limit";
            return yield* failed(`What is left of the ${name} limit is not known, so nothing can stop at it. ${why}`);
          }
          if (left.remaining <= line.remaining) {
            return yield* failed(
              `Only ${left.remaining}% of the ${name} limit is left, so ${line.remaining}% is reached already. Tell the user and ask how to go on`,
            );
          }
        }
        yield* usageStops.set(threadId, stop);
        return yield* usage(caller);
      });

      const clearUsageStop = Effect.fn("CliService.clearUsageStop")(function* (caller: Caller) {
        yield* usageStops.clear((yield* ownStop(caller)).threadId);
        return yield* usage(caller);
      });

      const readThread = Effect.fn("CliService.readThread")(function* (
        threadId: string,
        { last, activity }: Parameters<CliService["Service"]["readThread"]>[1],
      ) {
        const workspace = yield* store.workspace;
        const thread = yield* findThread(workspace, threadId);
        const events = yield* store.threadEvents(threadId, 0);
        const messages = events.flatMap(({ at, event }): Array<CliMessage> => {
          switch (event._tag) {
            case "TurnStarted":
            case "TurnSteered":
              // Of these only the request is in anyone's words.
              if (event.usage !== undefined || (event.project !== undefined && event.project._tag !== "Request"))
                return [];
              return [
                {
                  from: "user",
                  fromThread: event.fromThread ?? event.report?.threadId ?? null,
                  fromApp: event.fromApp ?? null,
                  text: event.text,
                  at,
                },
              ];
            case "MessageCompleted":
              return event.parentToolUseId === undefined && event.text !== ""
                ? [{ from: "agent", fromThread: null, fromApp: null, text: event.text, at }]
                : [];
            default:
              return [];
          }
        });
        return {
          thread: toThread(workspace, thread),
          messages: messages.slice(-Math.max(1, last)),
          activity: activity ? activityOf(events) : null,
        };
      });

      const readTerminal = Effect.fn("CliService.readTerminal")(function* (caller: Caller, name: string, last: number) {
        if (caller._tag !== "Thread") {
          return yield* failed(
            "Only the agent of a hiramake thread can read a terminal, once the user has pointed at it",
          );
        }
        const thread = yield* findThread(yield* store.workspace, caller.threadId);
        const events = yield* store.threadEvents(thread.threadId, 0);
        if (!events.some(({ event }) => pointsAtTerminal(event, name))) {
          return yield* failed(
            `The user has not pointed at a terminal "${name}" in this thread, so you can't read it. Ask them to pick it with @ in a message if you need it`,
          );
        }
        const { terminal, text, hasEarlier } = yield* terminals
          .read({ cwd: thread.cwd, name, lines: Math.max(1, last) })
          .pipe(
            Effect.mapError(() =>
              failed(
                `The terminal "${name}" is not open in this folder any more, so its output is gone. Tell the user if you need it`,
              ),
            ),
          );
        const { run, status, exitCode } = terminal;
        return { name, run: run?.name ?? null, status, exitCode, text, hasEarlier };
      });

      const addRepository = Effect.fn("CliService.addRepository")(function* (caller: Caller, path: string) {
        yield* onlyForApps(caller);
        const known = placeAt(yield* store.workspace, path);
        if (known !== undefined) return toRepository(known.repository);
        const { cwd } = yield* repositories.addRepository(path).pipe(explained);
        return toRepository(yield* findRepository(yield* store.workspace, caller, cwd));
      });

      const listModels = Effect.gen(function* () {
        const { settings } = yield* store.workspace;
        const { providers: catalog } = yield* providers.listProviderModels();
        return catalog.map(({ provider, models, defaultModelId, error }): CliModels => ({
          provider,
          default: settings.agents[provider].defaultModel ?? defaultModelId,
          models: models.map(({ id, name, supportedEfforts }) => ({
            id,
            name,
            ...(supportedEfforts === undefined ? {} : { efforts: supportedEfforts }),
          })),
          error,
        }));
      });

      /**
       * The last turn of a thread, if it is over, with the last thing the agent said in it, and why the next message in
       * the queue could not be sent since.
       */
      const lastTurn = Effect.fnUntraced(function* (
        thread: ThreadState,
      ): Effect.fn.Return<Pick<CliProgress, "ended" | "unsent">> {
        if (thread.activeTurnId !== null) return { ended: null, unsent: null };
        const events = (yield* store.threadEvents(thread.threadId, 0)).map(({ event }) => event);
        const end = events.findLast((event) => event._tag === "TurnCompleted");
        if (end === undefined) return { ended: null, unsent: null };
        const said = events.findLast(
          (event) =>
            event._tag === "MessageCompleted" &&
            event.turnId === end.turnId &&
            event.parentToolUseId === undefined &&
            event.text.trim() !== "",
        );
        return {
          ended: {
            status: end.status,
            error: end.error ?? null,
            reply: said?._tag === "MessageCompleted" ? said.text : null,
          },
          unsent: whyUnsent(thread, events),
        };
      });

      /** Whether nothing more happens in the thread until someone does something. */
      const isAtRest = Effect.fnUntraced(function* (thread: ThreadState) {
        if (thread.pendingApprovals.length > 0) return true;
        // Its agent goes on once it has their reports.
        if (thread.activeTurnId !== null || thread.delegates.length > 0) return false;
        if (thread.queuedMessages.length === 0 || thread.usageStop?.reached != null) return true;
        // The next one is about to be sent, but not after a turn that did not end well, nor once that has failed.
        const { ended, unsent } = yield* lastTurn(thread);
        return ended?.status !== "completed" || unsent !== null;
      });

      const waitThread = Effect.fn("CliService.waitThread")(function* (
        caller: Caller,
        threadId: string,
        seconds: number,
      ) {
        yield* onlyForApps(caller);
        const read = Effect.flatMap(store.workspace, (workspace) => findThread(workspace, threadId));
        yield* Effect.flatMap(read, isAtRest).pipe(
          Effect.repeat({ until: (atRest) => atRest, schedule: Schedule.spaced("200 millis") }),
          Effect.timeoutOption(Duration.seconds(Math.min(Math.max(seconds, 0), MAX_WAIT_SECONDS))),
        );
        const thread = yield* read;
        return {
          thread: toThread(yield* store.workspace, thread),
          requests: thread.pendingApprovals.map((approval) => toRequest(thread, approval)),
          ...(yield* lastTurn(thread)),
        };
      });

      /** The request that the thread still waits with. */
      const findRequest = Effect.fnUntraced(function* (thread: ThreadState, requestId: string) {
        const approval = thread.pendingApprovals.find((approval) => approval.requestId === requestId);
        if (approval !== undefined) return toRequest(thread, approval);
        return yield* failed(
          `The thread does not wait for this any more: ${requestId}. It may have been answered in hiramake. Call \`wait_thread\` to see how it stands`,
        );
      });

      const respond = (
        threadId: string,
        requestId: string,
        response: Parameters<typeof providers.respondToApproval>[2],
      ) =>
        providers
          .respondToApproval(threadId, requestId, response)
          .pipe(
            Effect.mapError((err) =>
              failed(
                err._tag === "ThreadNotFound"
                  ? `Thread not found: ${threadId}`
                  : `The thread does not wait for this any more: ${requestId}. It may have been answered in hiramake. Call \`wait_thread\` to see how it stands`,
              ),
            ),
          );

      const answerQuestion = Effect.fn("CliService.answerQuestion")(function* (
        caller: Caller,
        threadId: string,
        requestId: string,
        answers: Readonly<Record<string, string>>,
      ) {
        yield* onlyForApps(caller);
        const workspace = yield* store.workspace;
        const thread = yield* findThread(workspace, threadId);
        const request = yield* findRequest(thread, requestId);
        if (request._tag !== "Question") {
          return yield* failed(
            "This is something that only the user can decide on or fill in. Call `wait_thread`, which asks them or gives you a link for them",
          );
        }
        yield* checkMode(workspace, caller, thread);
        const questions = request.questions.map(({ question }) => question);
        const missing = questions.filter((question) => answers[question] === undefined);
        const unknown = Object.keys(answers).filter((question) => !questions.includes(question));
        if (missing.length > 0 || unknown.length > 0) {
          return yield* failed(`Answer each of these questions, by its exact text: ${JSON.stringify(questions)}`);
        }
        yield* respond(threadId, requestId, { decision: "allow", answers });
      });

      const answerApproval = Effect.fn("CliService.answerApproval")(function* (
        caller: Caller,
        threadId: string,
        requestId: string,
        decision: Decision,
      ) {
        yield* onlyForApps(caller);
        const request = yield* findRequest(yield* findThread(yield* store.workspace, threadId), requestId);
        if (request._tag !== "Approval")
          return yield* failed("This is a question or a form, not a request for approval");
        yield* respond(threadId, requestId, { decision });
      });

      return CliService.of({
        status,
        addRepository,
        listModels,
        waitThread,
        answerQuestion,
        answerApproval,
        listRepositories: Effect.map(store.workspace, (workspace) => orderedRepositories(workspace).map(toRepository)),
        listProjects: Effect.map(store.workspace, (workspace) =>
          orderedProjects(workspace).map((project) => toProject(workspace, project)),
        ),
        listWorktrees,
        createWorktree,
        discardWorktree,
        listThreads,
        startThread,
        delegate,
        stopThread,
        sendMessage,
        runGitAction,
        readThread,
        readTerminal,
        usage,
        setUsageStop,
        clearUsageStop,
      });
    }),
  );
}
