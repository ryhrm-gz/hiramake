import { resolve } from "node:path";
import { Console, Effect, FileSystem, Option, Stdio, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { EffortLevels, formatModelMention, parseModelMentions, ProviderKinds } from "@hiramake/protocol";
import { guides, overview, topics } from "./guides";
import {
  showConversation,
  showCreated,
  showDelegated,
  showProjects,
  showStatus,
  showStopped,
  showThreads,
  showWorktrees,
} from "./output";
import { ask, HrmkError, Server } from "./Server";

const json = Flag.Boolean("json").pipe(Flag.withDescription("Output as JSON"), Flag.withDefault(false));

const print = <A>(value: A, asJson: boolean, show: (value: A) => string) =>
  Console.log(asJson ? JSON.stringify(value, null, 2) : show(value));

/** The server knows folders by their whole path, and a project also by its name. */
const asProject = (project: string) =>
  project.includes("/") || project === "." || project === ".." ? resolve(project) : project;

const project = Flag.String("project").pipe(
  Flag.withDescription("Project name or directory (defaults to the current project)"),
  Flag.map(asProject),
  Flag.optional,
);

const last = (description: string, count: number) =>
  Flag.Int("last").pipe(
    Flag.withDescription(description),
    Flag.filter(
      (count) => count >= 1,
      (count) => `Must be at least 1 (got ${count})`,
    ),
    Flag.withDefault(count),
  );

const readStdin = Effect.gen(function* () {
  const { stdin } = yield* Stdio.Stdio;
  return yield* stdin.pipe(Stream.decodeText(), Stream.mkString);
}).pipe(Effect.mapError(({ message }) => new HrmkError({ message: `Failed to read stdin: ${message}` })));

const promptFlags = {
  prompt: Flag.String("prompt").pipe(
    Flag.withDescription("Prompt for the agent (use - to read from stdin)"),
    Flag.optional,
  ),
  file: Flag.String("from-file").pipe(
    Flag.withDescription("File containing the prompt for the agent"),
    Flag.withMetavar("path"),
    Flag.optional,
  ),
};

interface Prompt {
  readonly prompt: Option.Option<string>;
  readonly file: Option.Option<string>;
}

/** The text of the prompt, or null if none was given. */
const readPrompt = Effect.fnUntraced(function* ({ prompt, file }: Prompt) {
  if (Option.isSome(prompt) && Option.isSome(file)) {
    return yield* new HrmkError({ message: "Cannot specify both --prompt and --from-file" });
  }
  if (Option.isNone(prompt) && Option.isNone(file)) return null;
  const text = Option.isSome(file)
    ? yield* FileSystem.FileSystem.use((fs) => fs.readFileString(file.value)).pipe(
        Effect.mapError(({ message }) => new HrmkError({ message: `Failed to read file: ${message}` })),
      )
    : Option.getOrThrow(prompt) === "-"
      ? yield* readStdin
      : Option.getOrThrow(prompt);
  if (text.trim() === "") return yield* new HrmkError({ message: "Prompt is empty" });
  return text;
});

const agentFlags = {
  provider: Flag.Literals("provider", ProviderKinds).pipe(
    Flag.withDescription("Agent provider (defaults to the current thread's)"),
    Flag.optional,
  ),
  model: Flag.String("model").pipe(Flag.withDescription("Model (defaults to settings)"), Flag.optional),
  effort: Flag.Literals("effort", EffortLevels).pipe(
    Flag.withDescription("Reasoning effort (defaults to settings)"),
    Flag.optional,
  ),
};

interface Agent {
  readonly provider: Option.Option<(typeof ProviderKinds)[number]>;
  readonly model: Option.Option<string>;
  readonly effort: Option.Option<(typeof EffortLevels)[number]>;
}

const agentOf = ({ provider, model, effort }: Agent) => ({
  provider: Option.getOrUndefined(provider),
  model: Option.getOrUndefined(model),
  effort: Option.getOrUndefined(effort),
});

const instructions = Command.make(
  "instructions",
  { topic: Argument.Literals("topic", topics).pipe(Argument.optional) },
  ({ topic }) => Console.log((Option.isSome(topic) ? guides[topic.value] : overview).trimEnd()),
).pipe(Command.withDescription("Show usage guides for agents (worktree, thread)"));

const status = Command.make("status", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.status()),
    (status) => print(status, json, showStatus),
  ),
).pipe(Command.withDescription("Show the current project, worktree, and thread"), Command.provide(Server.layer));

const projectList = Command.make("list", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.listProjects()),
    ({ projects }) => print(projects, json, showProjects),
  ),
).pipe(Command.withDescription("List projects"));

const worktreeList = Command.make("list", { project, json }, ({ project, json }) =>
  Effect.flatMap(
    ask((server) => server.listWorktrees({ query: { project: Option.getOrUndefined(project) } })),
    ({ worktrees }) => print(worktrees, json, showWorktrees),
  ),
).pipe(Command.withDescription("List worktrees in a project"));

const worktreeCreate = Command.make(
  "create",
  {
    project,
    branch: Flag.String("branch").pipe(
      Flag.withDescription("New branch name (generated automatically if omitted)"),
      Flag.optional,
    ),
    title: Flag.String("title").pipe(
      Flag.withDescription(
        "What it is for, in a few words and in the user's language (required for an agent without a prompt)",
      ),
      Flag.optional,
    ),
    ...promptFlags,
    ...agentFlags,
    json,
  },
  Effect.fnUntraced(function* ({ project, branch, title, prompt, file, json, ...agent }) {
    if (Option.isSome(title) && title.value.trim() === "") return yield* new HrmkError({ message: "Title is empty" });
    const text = yield* readPrompt({ prompt, file });
    if (text === null && Object.values(agent).some(Option.isSome)) {
      return yield* new HrmkError({
        message: "--provider, --model, and --effort require --prompt or --from-file",
      });
    }
    const created = yield* ask((server) =>
      server.createWorktree({
        payload: {
          project: Option.getOrUndefined(project),
          branch: Option.getOrUndefined(branch),
          title: Option.getOrUndefined(title),
          thread: text === null ? undefined : { text, ...agentOf(agent) },
        },
      }),
    );
    yield* print(created, json, showCreated);
  }),
).pipe(Command.withDescription("Create a worktree, and optionally start a thread with --prompt or --from-file"));

const worktreeDiscard = Command.make(
  "discard",
  { path: Argument.String("path").pipe(Argument.withDescription("Worktree directory")), json },
  ({ path, json }) =>
    Effect.flatMap(
      ask((server) => server.discardWorktree({ payload: { path: resolve(path) } })),
      (removed) => print(removed, json, ({ path }) => `removed: ${path}`),
    ),
).pipe(Command.withDescription("Remove an unused worktree"));

const threadList = Command.make(
  "list",
  {
    project,
    last: last("Number of threads to show (newest first)", 20),
    json,
  },
  ({ project, last, json }) =>
    Effect.flatMap(
      ask((server) => server.listThreads({ query: { project: Option.getOrUndefined(project) } })),
      ({ threads }) => print(threads.slice(0, last), json, showThreads),
    ),
).pipe(Command.withDescription("List threads in a project"));

const threadId = Argument.String("thread").pipe(Argument.withDescription("Thread ID"));

const threadStart = Command.make(
  "start",
  {
    path: Flag.String("path").pipe(
      Flag.withDescription("Project or worktree directory (defaults to the current location)"),
      Flag.optional,
    ),
    ...promptFlags,
    ...agentFlags,
    json,
  },
  Effect.fnUntraced(function* ({ path, prompt, file, json, ...agent }) {
    const text = yield* readPrompt({ prompt, file });
    if (text === null) return yield* new HrmkError({ message: "Specify --prompt or --from-file" });
    const started = yield* ask((server) =>
      server.startThread({
        payload: { path: Option.getOrUndefined(Option.map(path, (path) => resolve(path))), text, ...agentOf(agent) },
      }),
    );
    yield* print(started, json, ({ threadId, path }) => `thread: ${threadId}\npath: ${path}`);
  }),
).pipe(Command.withDescription("Start a thread"));

/** `provider/model`, or the whole mention as it stands in the user's message. */
const readModel = (value: string) => {
  const name = value.replace(/^@model:/, "");
  const [mention] = parseModelMentions(`@model:${name}`);
  return mention === undefined || formatModelMention(mention) !== `@model:${name}`
    ? Effect.fail(new HrmkError({ message: `Not a model: ${value}. Expected <provider>/<model>` }))
    : Effect.succeed(mention);
};

const threadDelegate = Command.make(
  "delegate",
  {
    to: Flag.String("to").pipe(
      Flag.withDescription("Model to hand the work to, as the user mentioned it"),
      Flag.withMetavar("provider/model"),
    ),
    title: Flag.String("title").pipe(
      Flag.withDescription("What it is to do, in a few words and in the user's language"),
    ),
    ...promptFlags,
    effort: agentFlags.effort,
    worktree: Flag.Boolean("worktree").pipe(
      Flag.withDescription("Have it work in a new worktree, which starts from the commit checked out here"),
      Flag.withDefault(false),
    ),
    json,
  },
  Effect.fnUntraced(function* ({ to, title, prompt, file, effort, worktree, json }) {
    if (title.trim() === "") return yield* new HrmkError({ message: "Title is empty" });
    const mention = yield* readModel(to);
    const text = yield* readPrompt({ prompt, file });
    if (text === null) return yield* new HrmkError({ message: "Specify --prompt or --from-file" });
    const started = yield* ask((server) =>
      server.delegate({ payload: { to: mention, title, text, effort: Option.getOrUndefined(effort), worktree } }),
    );
    yield* print(started, json, showDelegated);
  }),
).pipe(Command.withDescription("Have a model that the user mentioned do a part of the work, and report back"));

const threadStop = Command.make("stop", { thread: threadId, json }, ({ thread, json }) =>
  Effect.flatMap(
    ask((server) => server.stopThread({ params: { threadId: thread } })),
    (stopped) => print(stopped, json, showStopped),
  ),
).pipe(Command.withDescription("Stop the work that you handed over to a thread"));

const threadSend = Command.make(
  "send",
  {
    thread: threadId,
    text: Argument.String("text").pipe(Argument.withDescription("Message (use - to read from stdin)")),
    json,
  },
  Effect.fnUntraced(function* ({ thread, text, json }) {
    const message = text === "-" ? yield* readStdin : text;
    if (message.trim() === "") return yield* new HrmkError({ message: "Message is empty" });
    const sent = yield* ask((server) =>
      server.sendMessage({ params: { threadId: thread }, payload: { text: message } }),
    );
    yield* print(sent, json, ({ thread }) => showThreads([thread]));
  }),
).pipe(Command.withDescription("Send a message to a thread (queues if a turn is running)"));

const threadRead = Command.make(
  "read",
  {
    thread: threadId,
    last: last("Number of messages to show", 10),
    json,
  },
  ({ thread, last, json }) =>
    Effect.flatMap(
      ask((server) => server.readThread({ params: { threadId: thread }, query: { last } })),
      (read) => print(read, json, ({ thread, messages }) => showConversation(thread, messages)),
    ),
).pipe(Command.withDescription("Show recent messages in a thread"));

export const hrmk = Command.make("hrmk").pipe(
  Command.withDescription("Manage hiramake projects, worktrees, and threads"),
  Command.withSubcommands([
    instructions,
    status,
    Command.make("project").pipe(
      Command.withDescription("Manage projects"),
      Command.withSubcommands([projectList]),
      Command.provide(Server.layer),
    ),
    Command.make("worktree").pipe(
      Command.withDescription("Manage worktrees"),
      Command.withSubcommands([worktreeList, worktreeCreate, worktreeDiscard]),
      Command.provide(Server.layer),
    ),
    Command.make("thread").pipe(
      Command.withDescription("Manage threads"),
      Command.withSubcommands([threadList, threadStart, threadDelegate, threadStop, threadSend, threadRead]),
      Command.provide(Server.layer),
    ),
  ]),
);
