import { Effect, Layer, Schema } from "effect";
import { McpServer, Tool, Toolkit } from "effect/ai";
import {
  Decision,
  DeclaredOutcome,
  EffortLevel,
  GitAction,
  MAX_RUNNING_THREADS,
  MemberApprovalMode,
  MergeMethod,
  PatrolInterval,
  type ProjectAction,
  type ProjectPatch,
  type ProjectRole,
  ProviderKind,
  UsageLine,
} from "@hiramake/protocol";
import { CurrentCaller } from "@hiramake/protocol/cli";
import { ProjectAgents, ToolRefused } from "../projects/ProjectAgents";

/**
 * The tools of the agents of a project, with a set for its lead, one for its other threads and one for all. An agent is
 * shown only those that are for it. How they go together is in what each is told at the start (`projectInstructions`).
 */

const Text = Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty());

const tool = <const Name extends string, Parameters extends Schema.Constraint>(
  name: Name,
  description: string,
  parameters: Parameters,
) =>
  Tool.make(name, {
    description,
    parameters,
    success: Schema.String,
    failure: ToolRefused,
    dependencies: [CurrentCaller],
  })
    // High-impact operations require user approval cards; direct tools stay inside the app.
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false);

const reading = <const Name extends string, Parameters extends Schema.Constraint>(
  name: Name,
  description: string,
  parameters: Parameters,
) => tool(name, description, parameters).annotate(Tool.Readonly, true);

const ThreadId = Text.annotate({ description: "The thread's id, from `project_status` or `propose_threads`" });
const Next = Schema.String.annotate({
  description:
    "What you want to do once it is done, in a sentence. You get it back then, when this may be a long way up in the conversation",
});

const ModelParam = Schema.Struct({
  provider: ProviderKind,
  model: Schema.optional(Schema.NullOr(Schema.String)),
  effort: Schema.optional(Schema.NullOr(EffortLevel)),
});

const ActionParam = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("merge_into_base"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("merge_from_base"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("push_branch"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("commit_and_push"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("create_pull_request"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("merge_pull_request"),
    item_id: ThreadId,
    method: Schema.optional(MergeMethod),
    auto: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("cancel_auto_merge"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("mark_pull_request_ready"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("rerun_failed_checks"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("remove_worktree"),
    item_id: ThreadId,
    skip_teardown: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("delete_thread"),
    item_id: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("rewind_thread"),
    item_id: ThreadId,
    turn_id: Text,
  }),
  Schema.Struct({
    type: Schema.Literal("update_project"),
    name: Schema.optional(Schema.String),
    goal: Schema.optional(Schema.String),
    instructions: Schema.optional(Schema.String).annotate({
      description: "Replaces the full project instructions text",
    }),
    append_instructions: Schema.optional(Text).annotate({
      description: "Appends a line to the project instructions without replacing existing ones",
    }),
    repositories: Schema.optional(Schema.Array(Text)).annotate({
      description: "Repository names, paths, or IDs for this project",
    }),
    new_threads: Schema.optional(Schema.Literals(["propose", "start"])),
    max_running: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_RUNNING_THREADS }))),
    auto_fix: Schema.optional(Schema.Boolean),
    patrol: Schema.optional(PatrolInterval),
    thread_model: Schema.optional(ModelParam),
    usage_line: Schema.optional(Schema.NullOr(UsageLine)),
    member_approvals: Schema.optional(MemberApprovalMode),
  }),
  Schema.Struct({ type: Schema.Literal("pause_project") }),
  Schema.Struct({ type: Schema.Literal("resume_project") }),
  Schema.Struct({ type: Schema.Literal("delete_project") }),
  Schema.Struct({
    type: Schema.Literal("add_repository"),
    path: Text.annotate({ description: "Absolute path to a Git repository root folder" }),
    attach_to_project: Schema.optional(Schema.Boolean).annotate({
      description: "Also attach the repository to this project (default true)",
    }),
  }),
]);

type ActionParam = typeof ActionParam.Type;

const toModelChoice = ({ provider, model = null, effort = null }: typeof ModelParam.Type) => ({
  provider,
  model,
  effort,
});

const toProjectAction = (param: ActionParam): ProjectAction => {
  switch (param.type) {
    case "merge_into_base":
      return { _tag: "MergeIntoBase", itemId: param.item_id };
    case "merge_from_base":
      return { _tag: "MergeFromBase", itemId: param.item_id };
    case "push_branch":
      return { _tag: "PushBranch", itemId: param.item_id };
    case "commit_and_push":
      return { _tag: "CommitAndPush", itemId: param.item_id };
    case "create_pull_request":
      return { _tag: "CreatePullRequest", itemId: param.item_id };
    case "merge_pull_request":
      return {
        _tag: "MergePullRequest",
        itemId: param.item_id,
        ...(param.method === undefined ? {} : { method: param.method }),
        ...(param.auto === undefined ? {} : { auto: param.auto }),
      };
    case "cancel_auto_merge":
      return { _tag: "CancelAutoMerge", itemId: param.item_id };
    case "mark_pull_request_ready":
      return { _tag: "MarkPullRequestReady", itemId: param.item_id };
    case "rerun_failed_checks":
      return { _tag: "RerunFailedChecks", itemId: param.item_id };
    case "remove_worktree":
      return {
        _tag: "RemoveWorktree",
        itemId: param.item_id,
        ...(param.skip_teardown === undefined ? {} : { skipTeardown: param.skip_teardown }),
      };
    case "delete_thread":
      return { _tag: "DeleteThread", itemId: param.item_id };
    case "rewind_thread":
      return { _tag: "RewindThread", itemId: param.item_id, turnId: param.turn_id };
    case "update_project": {
      const settings: NonNullable<ProjectPatch["settings"]> = {
        ...(param.new_threads === undefined ? {} : { newThreads: param.new_threads }),
        ...(param.max_running === undefined ? {} : { maxRunning: param.max_running }),
        ...(param.auto_fix === undefined ? {} : { autoFix: param.auto_fix }),
        ...(param.patrol === undefined ? {} : { patrol: param.patrol }),
        ...(param.thread_model === undefined ? {} : { threadModel: toModelChoice(param.thread_model) }),
        ...(param.usage_line === undefined ? {} : { usageLine: param.usage_line }),
        ...(param.member_approvals === undefined ? {} : { memberApprovals: param.member_approvals }),
      };
      const patch: ProjectPatch = {
        ...(param.name === undefined ? {} : { name: param.name }),
        ...(param.goal === undefined ? {} : { goal: param.goal }),
        ...(param.instructions === undefined ? {} : { instructions: param.instructions }),
        ...(param.repositories === undefined ? {} : { repositoryIds: param.repositories }),
        ...(Object.keys(settings).length === 0 ? {} : { settings }),
      };
      return {
        _tag: "UpdateProject",
        patch,
        ...(param.append_instructions === undefined ? {} : { appendInstructions: param.append_instructions }),
      };
    }
    case "pause_project":
      return { _tag: "PauseProject" };
    case "resume_project":
      return { _tag: "ResumeProject" };
    case "delete_project":
      return { _tag: "DeleteProject" };
    case "add_repository":
      return {
        _tag: "AddRepository",
        path: param.path,
        attachToProject: param.attach_to_project ?? true,
      };
  }
};

const MemoTitle = Text.annotate({ description: "The memo's title, which tells the others whether it is for them" });

const LeadToolkit = Toolkit.make(
  reading(
    "project_status",
    "Shows the project as it stands: its goal, instructions, repositories, settings, pending actions, pending member approvals, timers, memos, and each thread's id, state, worktree and pull request.",
    Tool.EmptyParams,
  ),
  tool(
    "propose_threads",
    "Proposes threads to the user, who sees them in this conversation with a button that starts them. If the project is set to start threads at once, they start without that. Propose together only what can be worked on at the same time.",
    Schema.Struct({
      threads: Schema.NonEmptyArray(
        Schema.Struct({
          repository: Text.annotate({ description: "The name of one of the project's repositories" }),
          title: Text.annotate({ description: "What it is about, in a few words, in the user's language" }),
          request: Text.annotate({
            description:
              "What is to be done and why, for an agent that knows nothing of this conversation, in the user's language. Markdown",
          }),
          done_when: Text.annotate({
            description: "By what anyone can tell that it is done: something to see, run or measure",
          }),
          model: Schema.optional(ModelParam).annotate({
            description: "Optional model override for this thread instead of the project's default thread model",
          }),
        }),
      ),
      next: Next,
    }),
  ),
  tool(
    "start_threads",
    "Starts threads that you proposed. Call it only when the user has told you to start them, in their own words in this conversation.",
    Schema.Struct({ ids: Schema.NonEmptyArray(ThreadId) }),
  ),
  tool(
    "message_thread",
    "Has a thread of the project go on with a message of yours: to correct something, or with the answer it needs. By default it waits until the thread is not at work; set `steer: true` to deliver directly into a running turn.",
    Schema.Struct({
      id: ThreadId,
      message: Text,
      next: Next,
      steer: Schema.optional(Schema.Boolean).annotate({
        description: "Send immediately into the running turn instead of waiting for it to finish",
      }),
    }),
  ),
  reading(
    "read_thread",
    "Shows where a thread stands: its state, worktree, branch and pull request, the files it changed, and what its agent said last.",
    Schema.Struct({
      id: ThreadId,
      last: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })).annotate({
        description: "How many of its last messages to show. 1 is mostly enough",
      }),
    }),
  ),
  tool(
    "stop_thread",
    "Stops the running turn of a member thread (and any delegates it started).",
    Schema.Struct({ id: ThreadId }),
  ),
  tool("decline_thread", "Withdraws a proposed thread that has not been started yet.", Schema.Struct({ id: ThreadId })),
  tool(
    "complete_thread",
    "Marks a started thread as completed or reopens it.",
    Schema.Struct({
      id: ThreadId,
      completed: Schema.Boolean.annotate({ description: "true to mark completed, false to reopen" }),
    }),
  ),
  tool(
    "clear_waits",
    "Clears scheduled timers (by `timer_ids`) or all active timers and thread waits when omitted.",
    Schema.Struct({
      timer_ids: Schema.optional(Schema.Array(Text)).annotate({
        description: "Specific timer IDs from `project_status` to clear; omit to clear all timers and waits",
      }),
    }),
  ),
  tool(
    "run_git_action",
    "Runs a git action in a member thread using the user's configured git instructions (`commit`, `commitAndPush`, `createPullRequest`, `resolveConflicts`, `fixChecks`, `addressReview`). Actions that push (`commitAndPush`, `createPullRequest`) are allowed directly in turns requested by the user; otherwise propose them with `propose_actions`.",
    Schema.Struct({
      id: ThreadId,
      action: GitAction,
      next: Next,
    }),
  ),
  tool(
    "refresh_pull_request",
    "Fetches the latest GitHub pull request and check status for a member thread's worktree.",
    Schema.Struct({ id: ThreadId }),
  ),
  tool(
    "wait_until",
    "Wakes you after a time, to look at something that nothing else tells you of. Not for threads: you are woken for those anyway.",
    Schema.Struct({
      minutes: Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: "From now. At most 14 days" }),
      note: Text.annotate({ description: "What you want to do then. You get it back at that time" }),
    }),
  ),
  tool(
    "propose_actions",
    "Proposes high-impact actions for the user to approve with buttons in this conversation: merging local branches or pull requests, pushing, PR management, force-removing worktrees, deleting/rewinding threads, updating project goal/instructions/settings/repositories, pausing/resuming/deleting the project, or adding a repository. The server executes each approved action and wakes you with the result.",
    Schema.Struct({
      actions: Schema.NonEmptyArray(
        Schema.Struct({
          summary: Text.annotate({
            description: "Short description of what will happen, in the user's language",
          }),
          reason: Text.annotate({
            description: "Why you recommend this action, in the user's language",
          }),
          action: ActionParam,
        }),
      ),
      next: Next,
    }),
  ),
  tool(
    "pause_project",
    "Pauses the project and stops running member turns immediately. Allowed directly only when the user asked for it in this turn; otherwise propose `pause_project` via `propose_actions`.",
    Tool.EmptyParams,
  ),
  tool(
    "resume_project",
    "Resumes a paused project immediately. Allowed directly only when the user asked for it in this turn; otherwise propose `resume_project` via `propose_actions`.",
    Tool.EmptyParams,
  ),
  tool("delete_memo", "Deletes a shared memo of the project.", Schema.Struct({ title: MemoTitle })),
  reading(
    "list_member_approvals",
    "Lists all pending tool approval requests and questions from the project's member threads (and their delegates).",
    Tool.EmptyParams,
  ),
  tool(
    "answer_member_question",
    "Answers a pending question asked by a member thread.",
    Schema.Struct({
      id: ThreadId,
      request_id: Text.annotate({ description: "The requestId from `list_member_approvals` or `<member_approvals>`" }),
      answers: Schema.NonEmptyArray(
        Schema.Struct({
          question: Text.annotate({ description: "The exact question text" }),
          answer: Text.annotate({ description: "The chosen option label or answer" }),
        }),
      ),
    }),
  ),
  tool(
    "respond_to_member_approval",
    'Approves or denies a pending tool approval request on a member thread. Allowed when the project delegates member approvals to the lead (`member_approvals: "lead"`), or in a turn where the user explicitly asked you to judge and approve.',
    Schema.Struct({
      id: ThreadId,
      request_id: Text.annotate({ description: "The requestId from `list_member_approvals` or `<member_approvals>`" }),
      decision: Decision,
      reason: Schema.optional(Schema.String).annotate({
        description: "Optional explanation passed along when denying or approving",
      }),
    }),
  ),
);

const MemberToolkit = Toolkit.make(
  tool(
    "finish_work",
    "Says how your work stands. Call it once, right before you end your turn.",
    Schema.Struct({
      outcome: DeclaredOutcome.annotate({
        description:
          "`review`: there are changes, ready to be looked at. `done`: there is nothing to look at or merge, as when you were only to find something out. `decision`: you can't go on without an answer",
      }),
      summary: Text.annotate({
        description:
          "For the user and the lead, in the user's language: what you did, how you checked it and what is left. For `done`, what you found. For `decision`, the question, the options and which one you would take. Markdown",
      }),
    }),
  ),
);

const MemoToolkit = Toolkit.make(
  reading(
    "list_memos",
    "Lists the memos that the project's agents and the user wrote for each other.",
    Tool.EmptyParams,
  ),
  reading("read_memo", "Shows a memo of the project.", Schema.Struct({ title: MemoTitle })),
  tool(
    "write_memo",
    "Writes a memo for the project's other agents and the user. If there is one with this title, it is written anew; to change only a part of it, use `edit_memo`.",
    Schema.Struct({ title: MemoTitle, text: Schema.String.annotate({ description: "All of it, in Markdown" }) }),
  ),
  tool(
    "edit_memo",
    "Changes a part of a memo.",
    Schema.Struct({
      title: MemoTitle,
      from: Schema.String.annotate({
        description: "The text to replace, exactly as it is there. It must be there once",
      }),
      to: Schema.String.annotate({ description: "What takes its place" }),
    }),
  ),
);

/** The caller's thread. Terminals and other apps have no part in a project. */
const callingThread = Effect.flatMap(CurrentCaller, (caller) =>
  caller._tag === "Thread"
    ? Effect.succeed(caller.threadId)
    : Effect.fail(new ToolRefused({ message: "Only for the agents of a project" })),
);

const LeadHandlers = LeadToolkit.toLayer(
  Effect.gen(function* () {
    const agents = yield* ProjectAgents;
    return LeadToolkit.of({
      project_status: () => Effect.flatMap(callingThread, agents.status),
      propose_threads: ({ threads, next }) =>
        Effect.flatMap(callingThread, (threadId) =>
          agents.propose(threadId, {
            threads: threads.map(({ done_when: doneWhen, model, ...thread }) => ({
              ...thread,
              doneWhen,
              ...(model === undefined ? {} : { model: toModelChoice(model) }),
            })),
            next,
          }),
        ),
      start_threads: ({ ids }) => Effect.flatMap(callingThread, (threadId) => agents.start(threadId, ids)),
      message_thread: ({ id: itemId, message: text, next, steer }) =>
        Effect.flatMap(callingThread, (threadId) => agents.message(threadId, { itemId, text, next, steer })),
      read_thread: ({ id, last }) => Effect.flatMap(callingThread, (threadId) => agents.read(threadId, id, last)),
      stop_thread: ({ id }) => Effect.flatMap(callingThread, (threadId) => agents.stop(threadId, id)),
      decline_thread: ({ id }) => Effect.flatMap(callingThread, (threadId) => agents.decline(threadId, id)),
      complete_thread: ({ id, completed }) =>
        Effect.flatMap(callingThread, (threadId) => agents.complete(threadId, id, completed)),
      clear_waits: ({ timer_ids }) =>
        Effect.flatMap(callingThread, (threadId) => agents.clearWaits(threadId, timer_ids)),
      run_git_action: ({ id: itemId, action, next }) =>
        Effect.flatMap(callingThread, (threadId) => agents.runGitAction(threadId, { itemId, action, next })),
      refresh_pull_request: ({ id }) =>
        Effect.flatMap(callingThread, (threadId) => agents.refreshPullRequest(threadId, id)),
      wait_until: (input) => Effect.flatMap(callingThread, (threadId) => agents.waitUntil(threadId, input)),
      propose_actions: ({ actions, next }) =>
        Effect.flatMap(callingThread, (threadId) =>
          agents.proposeActions(threadId, {
            actions: actions.map(({ summary, reason, action }) => ({
              summary,
              reason,
              action: toProjectAction(action),
            })),
            next,
          }),
        ),
      pause_project: () => Effect.flatMap(callingThread, agents.pauseProject),
      resume_project: () => Effect.flatMap(callingThread, agents.resumeProject),
      delete_memo: ({ title }) => Effect.flatMap(callingThread, (threadId) => agents.deleteMemo(threadId, title)),
      list_member_approvals: () => Effect.flatMap(callingThread, agents.listMemberApprovals),
      answer_member_question: ({ id: itemId, request_id: requestId, answers }) =>
        Effect.flatMap(callingThread, (threadId) =>
          agents.answerMemberQuestion(threadId, {
            itemId,
            requestId,
            answers: Object.fromEntries(answers.map(({ question, answer }) => [question, answer])),
          }),
        ),
      respond_to_member_approval: ({ id: itemId, request_id: requestId, decision, reason }) =>
        Effect.flatMap(callingThread, (threadId) =>
          agents.respondToMemberApproval(threadId, { itemId, requestId, decision, reason }),
        ),
    });
  }),
);

const MemberHandlers = MemberToolkit.toLayer(
  Effect.gen(function* () {
    const agents = yield* ProjectAgents;
    return MemberToolkit.of({
      finish_work: (input) => Effect.flatMap(callingThread, (threadId) => agents.finish(threadId, input)),
    });
  }),
);

const MemoHandlers = MemoToolkit.toLayer(
  Effect.gen(function* () {
    const agents = yield* ProjectAgents;
    return MemoToolkit.of({
      list_memos: () => Effect.flatMap(callingThread, agents.listMemos),
      read_memo: ({ title }) => Effect.flatMap(callingThread, (threadId) => agents.readMemo(threadId, title)),
      write_memo: ({ title, text }) =>
        Effect.flatMap(callingThread, (threadId) => agents.writeMemo(threadId, title, text)),
      edit_memo: ({ title, from, to }) =>
        Effect.flatMap(callingThread, (threadId) => agents.editMemo(threadId, title, { from, to })),
    });
  }),
);

/** Lists a set of tools only to the agents that it is for. */
const visibleTo = (...roles: ReadonlyArray<ProjectRole>) =>
  McpServer.visibility(
    Effect.gen(function* () {
      const agents = yield* ProjectAgents;
      return () =>
        Effect.gen(function* () {
          const caller = yield* CurrentCaller;
          if (caller._tag !== "Thread") return false;
          const role = yield* agents.roleOf(caller.threadId);
          return role !== undefined && roles.includes(role);
        });
    }),
  ).layer;

export const ProjectToolsLive = Layer.mergeAll(
  McpServer.toolkit(LeadToolkit).pipe(Layer.provide(LeadHandlers), Layer.provide(visibleTo("lead"))),
  McpServer.toolkit(MemberToolkit).pipe(Layer.provide(MemberHandlers), Layer.provide(visibleTo("member"))),
  McpServer.toolkit(MemoToolkit).pipe(Layer.provide(MemoHandlers), Layer.provide(visibleTo("lead", "member"))),
);
