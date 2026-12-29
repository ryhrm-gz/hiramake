import { Effect, Layer, Schema } from "effect";
import { McpServer, Tool, Toolkit } from "effect/ai";
import { DeclaredOutcome, type ProjectRole } from "@hiramake/protocol";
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
    // All of it stays in the app. What has a consequence is up to the user, or can be taken back.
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

const LeadToolkit = Toolkit.make(
  reading(
    "project_status",
    "Shows the project as it stands: its goal, instructions and repositories, and for each thread its id, state, worktree and pull request.",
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
    "Has a thread of the project go on with a message of yours: to correct something, or with the answer it needs. It gets it once it is not at work.",
    Schema.Struct({ id: ThreadId, message: Text, next: Next }),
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
    "wait_until",
    "Wakes you after a time, to look at something that nothing else tells you of. Not for threads: you are woken for those anyway.",
    Schema.Struct({
      minutes: Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: "From now. At most 14 days" }),
      note: Text.annotate({ description: "What you want to do then. You get it back at that time" }),
    }),
  ),
  tool(
    "propose_instructions",
    "Proposes a sentence for the project's instructions, which every thread follows. The user sees it with buttons to add or decline it. Use it when the user says something that is to hold from now on.",
    Schema.Struct({
      text: Text.annotate({ description: "The sentence as it is to stand there, in the user's language" }),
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

const MemoTitle = Text.annotate({ description: "The memo's title, which tells the others whether it is for them" });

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
            threads: threads.map(({ done_when: doneWhen, ...thread }) => ({ ...thread, doneWhen })),
            next,
          }),
        ),
      start_threads: ({ ids }) => Effect.flatMap(callingThread, (threadId) => agents.start(threadId, ids)),
      message_thread: ({ id: itemId, message: text, next }) =>
        Effect.flatMap(callingThread, (threadId) => agents.message(threadId, { itemId, text, next })),
      read_thread: ({ id, last }) => Effect.flatMap(callingThread, (threadId) => agents.read(threadId, id, last)),
      wait_until: (input) => Effect.flatMap(callingThread, (threadId) => agents.waitUntil(threadId, input)),
      propose_instructions: ({ text }) =>
        Effect.flatMap(callingThread, (threadId) => agents.suggestInstructions(threadId, text)),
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
