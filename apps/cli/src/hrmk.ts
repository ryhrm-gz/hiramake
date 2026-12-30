import { resolve } from "node:path";
import { Array, Console, Effect, FileSystem, Option, Stdio, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { EffortLevels, formatModelMention, parseModelMentions, ProviderKinds } from "@hiramake/protocol";
import { guides, overview, topics } from "./guides";
import { serveMcp } from "./mcp";
import {
  showConversation,
  showCreated,
  showDelegated,
  showProject,
  showProjects,
  showRepositories,
  showStatus,
  showStopped,
  showTerminal,
  showThreads,
  showUsage,
  showWorktrees,
} from "./output";
import { ask, HrmkError, Server } from "./Server";

const json = Flag.Boolean("json").pipe(Flag.withDescription("Output as JSON"), Flag.withDefault(false));

const print = <A>(value: A, asJson: boolean, show: (value: A) => string) =>
  Console.log(asJson ? JSON.stringify(value, null, 2) : show(value));

/** The server knows folders by their whole path, and a repository also by its name. */
const asRepository = (repository: string) =>
  repository.includes("/") || repository === "." || repository === ".." ? resolve(repository) : repository;

const repository = Flag.String("repo").pipe(
  Flag.withDescription("Repository name or directory (defaults to the current repository)"),
  Flag.map(asRepository),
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
).pipe(Command.withDescription("Show usage guides for agents (worktree, thread, usage)"));

const status = Command.make("status", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.status()),
    (status) => print(status, json, showStatus),
  ),
).pipe(Command.withDescription("Show the current repository, worktree, and thread"), Command.provide(Server.layer));

const repositoryList = Command.make("list", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.listRepositories()),
    ({ repositories }) => print(repositories, json, showRepositories),
  ),
).pipe(Command.withDescription("List repositories"));

const projectList = Command.make("list", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.listProjects()),
    ({ projects }) => print(projects, json, showProjects),
  ),
).pipe(Command.withDescription("List projects"));

const projectShow = Command.make(
  "show",
  { name: Argument.String("project").pipe(Argument.withDescription("Project name")), json },
  Effect.fnUntraced(function* ({ name, json }) {
    const { projects } = yield* ask((server) => server.listProjects());
    const project = projects.find((project) => project.name.toLowerCase() === name.trim().toLowerCase());
    if (project === undefined) return yield* new HrmkError({ message: `Project not found: ${name}` });
    yield* print(project, json, showProject);
  }),
).pipe(Command.withDescription("Show a project and its threads"));

const worktreeList = Command.make("list", { repository, json }, ({ repository, json }) =>
  Effect.flatMap(
    ask((server) => server.listWorktrees({ query: { repository: Option.getOrUndefined(repository) } })),
    ({ worktrees }) => print(worktrees, json, showWorktrees),
  ),
).pipe(Command.withDescription("List worktrees in a repository"));

const worktreeCreate = Command.make(
  "create",
  {
    repository,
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
  Effect.fnUntraced(function* ({ repository, branch, title, prompt, file, json, ...agent }) {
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
          repository: Option.getOrUndefined(repository),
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
).pipe(Command.withDescription("Remove a worktree that is unused, or whose work is all merged"));

const threadList = Command.make(
  "list",
  {
    repository,
    last: last("Number of threads to show (newest first)", 20),
    json,
  },
  ({ repository, last, json }) =>
    Effect.flatMap(
      ask((server) => server.listThreads({ query: { repository: Option.getOrUndefined(repository) } })),
      ({ threads }) => print(threads.slice(0, last), json, showThreads),
    ),
).pipe(Command.withDescription("List threads in a repository"));

const threadId = Argument.String("thread").pipe(Argument.withDescription("Thread ID"));

const threadStart = Command.make(
  "start",
  {
    path: Flag.String("path").pipe(
      Flag.withDescription("Repository or worktree directory (defaults to the current location)"),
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

const terminalRead = Command.make(
  "read",
  {
    name: Argument.String("terminal").pipe(
      Argument.withDescription("What the user's message has after @terminal:, such as terminal-1"),
    ),
    last: last("Number of lines to show", 200),
    json,
  },
  ({ name, last, json }) =>
    Effect.flatMap(
      ask((server) => server.readTerminal({ params: { name }, query: { last } })),
      (terminal) => print(terminal, json, showTerminal),
    ),
).pipe(Command.withDescription("Show the last lines of a terminal that the user pointed at in this thread"));

const usage = Command.make(
  "usage",
  {
    provider: Flag.Literals("provider", ProviderKinds).pipe(
      Flag.withDescription("Agent provider (defaults to the current thread's, or to all in a terminal)"),
      Flag.optional,
    ),
    json,
  },
  ({ provider, json }) =>
    Effect.flatMap(
      ask((server) => server.usage({ query: { provider: Option.getOrUndefined(provider) } })),
      (usage) => print(usage, json, showUsage),
    ),
).pipe(Command.withDescription("Show what is left of the user's plan, and where this thread is to stop"));

const percentLeft = (percent: number) => percent >= 1 && percent <= 99;
const notPercentLeft = (percent: number) => `Must be from 1 to 99 (got ${percent})`;

const usageStopAt = Command.make(
  "stop-at",
  {
    fiveHour: Argument.Int("percent").pipe(
      Argument.withDescription("Percentage of the 5-hour limit that is to be left"),
      Argument.filter(percentLeft, notPercentLeft),
      Argument.optional,
    ),
    weekly: Flag.Int("weekly").pipe(
      Flag.withDescription("Percentage of the weekly limit that is to be left"),
      Flag.filter(percentLeft, notPercentLeft),
      Flag.optional,
    ),
    resume: Flag.Boolean("resume").pipe(
      Flag.withDescription("Go on once the limit that stopped the thread starts over"),
      Flag.withDefault(false),
    ),
    json,
  },
  Effect.fnUntraced(function* ({ fiveHour, weekly, resume, json }) {
    const lines = [
      ...Option.toArray(fiveHour).map((remaining) => ({ window: "fiveHour" as const, remaining })),
      ...Option.toArray(weekly).map((remaining) => ({ window: "weekly" as const, remaining })),
    ];
    if (!Array.isReadonlyArrayNonEmpty(lines)) {
      return yield* new HrmkError({ message: "Specify a percentage of the 5-hour limit, --weekly, or both" });
    }
    const usage = yield* ask((server) => server.setUsageStop({ payload: { lines, resume } }));
    yield* print(usage, json, showUsage);
  }),
).pipe(Command.withDescription("Have this thread stop once only so much of the user's plan is left"));

const usageClear = Command.make("clear", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.clearUsageStop()),
    (usage) => print(usage, json, showUsage),
  ),
).pipe(Command.withDescription("Have this thread no longer stop for what is left of the user's plan"));

const mcp = Command.make(
  "mcp",
  {
    app: Flag.String("app").pipe(
      Flag.withDescription("The app that runs this (defaults to the name it gives itself)"),
      Flag.optional,
    ),
    home: Flag.String("home").pipe(
      Flag.withDescription("Data directory of the hiramake to use (defaults to ~/.hiramake)"),
      Flag.optional,
    ),
  },
  ({ app, home }) => serveMcp({ appId: Option.getOrUndefined(app), home: Option.getOrUndefined(home) }),
).pipe(Command.withDescription("Serve hiramake to another app over MCP (stdio)"));

export const hrmk = Command.make("hrmk").pipe(
  Command.withDescription("Manage hiramake repositories, projects, worktrees, and threads"),
  Command.withSubcommands([
    instructions,
    status,
    Command.make("repo").pipe(
      Command.withDescription("Manage repositories"),
      Command.withSubcommands([repositoryList]),
      Command.provide(Server.layer),
    ),
    Command.make("project").pipe(
      Command.withDescription("Look at projects"),
      Command.withSubcommands([projectList, projectShow]),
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
    Command.make("terminal").pipe(
      Command.withDescription("Read the user's terminals"),
      Command.withSubcommands([terminalRead]),
      Command.provide(Server.layer),
    ),
    mcp,
    usage.pipe(Command.withSubcommands([usageStopAt, usageClear]), Command.provide(Server.layer)),
  ]),
);
