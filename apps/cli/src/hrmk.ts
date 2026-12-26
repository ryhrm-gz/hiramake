import { resolve } from "node:path";
import { Console, Effect, FileSystem, Option, Stdio, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { EffortLevels, ProviderKinds } from "@hiramake/protocol";
import { guides, overview, topics } from "./guides";
import { showConversation, showCreated, showProjects, showStatus, showThreads, showWorktrees } from "./output";
import { ask, HrmkError, Server } from "./Server";

const json = Flag.Boolean("json").pipe(Flag.withDescription("結果を JSON で出力する"), Flag.withDefault(false));

const print = <A>(value: A, asJson: boolean, show: (value: A) => string) =>
  Console.log(asJson ? JSON.stringify(value, null, 2) : show(value));

/** The server knows folders by their whole path, and a project also by its name. */
const asProject = (project: string) =>
  project.includes("/") || project === "." || project === ".." ? resolve(project) : project;

const project = Flag.String("project").pipe(
  Flag.withDescription("プロジェクトの名前かフォルダ（省略すると、いまのプロジェクト）"),
  Flag.map(asProject),
  Flag.optional,
);

const last = (description: string, count: number) =>
  Flag.Int("last").pipe(
    Flag.withDescription(description),
    Flag.filter(
      (count) => count >= 1,
      (count) => `Expected at least 1, got ${count}`,
    ),
    Flag.withDefault(count),
  );

const readStdin = Effect.gen(function* () {
  const { stdin } = yield* Stdio.Stdio;
  return yield* stdin.pipe(Stream.decodeText(), Stream.mkString);
}).pipe(Effect.mapError(({ message }) => new HrmkError({ message: `標準入力を読めません: ${message}` })));

const promptFlags = {
  prompt: Flag.String("prompt").pipe(
    Flag.withDescription("エージェントに頼むこと（- なら標準入力から読む）"),
    Flag.optional,
  ),
  file: Flag.String("from-file").pipe(
    Flag.withDescription("エージェントに頼むことを書いたファイル"),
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
    return yield* new HrmkError({ message: "--prompt と --from-file は同時に指定できません" });
  }
  if (Option.isNone(prompt) && Option.isNone(file)) return null;
  const text = Option.isSome(file)
    ? yield* FileSystem.FileSystem.use((fs) => fs.readFileString(file.value)).pipe(
        Effect.mapError(({ message }) => new HrmkError({ message: `ファイルを読めません: ${message}` })),
      )
    : Option.getOrThrow(prompt) === "-"
      ? yield* readStdin
      : Option.getOrThrow(prompt);
  if (text.trim() === "") return yield* new HrmkError({ message: "エージェントに頼むことが空です" });
  return text;
});

const agentFlags = {
  provider: Flag.Literals("provider", ProviderKinds).pipe(
    Flag.withDescription("エージェント（省略すると、いまのスレッドと同じもの）"),
    Flag.optional,
  ),
  model: Flag.String("model").pipe(Flag.withDescription("モデル（省略すると、設定の既定）"), Flag.optional),
  effort: Flag.Literals("effort", EffortLevels).pipe(
    Flag.withDescription("Effort（省略すると、設定の既定）"),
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
).pipe(Command.withDescription("エージェント向けの使い方を表示する（worktree、thread）"));

const status = Command.make("status", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.status()),
    (status) => print(status, json, showStatus),
  ),
).pipe(Command.withDescription("いまのプロジェクト、ワークツリー、スレッドを表示する"), Command.provide(Server.layer));

const projectList = Command.make("list", { json }, ({ json }) =>
  Effect.flatMap(
    ask((server) => server.listProjects()),
    ({ projects }) => print(projects, json, showProjects),
  ),
).pipe(Command.withDescription("プロジェクトの一覧を表示する"));

const worktreeList = Command.make("list", { project, json }, ({ project, json }) =>
  Effect.flatMap(
    ask((server) => server.listWorktrees({ query: { project: Option.getOrUndefined(project) } })),
    ({ worktrees }) => print(worktrees, json, showWorktrees),
  ),
).pipe(Command.withDescription("プロジェクトのワークツリーの一覧を表示する"));

const worktreeCreate = Command.make(
  "create",
  {
    project,
    branch: Flag.String("branch").pipe(
      Flag.withDescription("新しいブランチの名前（省略すると自動で付ける）"),
      Flag.optional,
    ),
    ...promptFlags,
    ...agentFlags,
    json,
  },
  Effect.fnUntraced(function* ({ project, branch, prompt, file, json, ...agent }) {
    const text = yield* readPrompt({ prompt, file });
    if (text === null && Object.values(agent).some(Option.isSome)) {
      return yield* new HrmkError({
        message: "--provider、--model、--effort は --prompt か --from-file と一緒に指定してください",
      });
    }
    const created = yield* ask((server) =>
      server.createWorktree({
        payload: {
          project: Option.getOrUndefined(project),
          branch: Option.getOrUndefined(branch),
          thread: text === null ? undefined : { text, ...agentOf(agent) },
        },
      }),
    );
    yield* print(created, json, showCreated);
  }),
).pipe(Command.withDescription("ワークツリーを作る。--prompt か --from-file があれば、そこでスレッドも始める"));

const worktreeDiscard = Command.make(
  "discard",
  { path: Argument.String("path").pipe(Argument.withDescription("ワークツリーのフォルダ")), json },
  ({ path, json }) =>
    Effect.flatMap(
      ask((server) => server.discardWorktree({ payload: { path: resolve(path) } })),
      (removed) => print(removed, json, ({ path }) => `removed: ${path}`),
    ),
).pipe(Command.withDescription("使われていないワークツリーを削除する"));

const threadList = Command.make(
  "list",
  {
    project,
    last: last("表示する件数（新しい順）", 20),
    json,
  },
  ({ project, last, json }) =>
    Effect.flatMap(
      ask((server) => server.listThreads({ query: { project: Option.getOrUndefined(project) } })),
      ({ threads }) => print(threads.slice(0, last), json, showThreads),
    ),
).pipe(Command.withDescription("プロジェクトのスレッドの一覧を表示する"));

const threadId = Argument.String("thread").pipe(Argument.withDescription("スレッドの ID"));

const threadStart = Command.make(
  "start",
  {
    path: Flag.String("path").pipe(
      Flag.withDescription("プロジェクトのフォルダかワークツリー（省略すると、いまの場所）"),
      Flag.optional,
    ),
    ...promptFlags,
    ...agentFlags,
    json,
  },
  Effect.fnUntraced(function* ({ path, prompt, file, json, ...agent }) {
    const text = yield* readPrompt({ prompt, file });
    if (text === null) return yield* new HrmkError({ message: "--prompt か --from-file を指定してください" });
    const started = yield* ask((server) =>
      server.startThread({
        payload: { path: Option.getOrUndefined(Option.map(path, (path) => resolve(path))), text, ...agentOf(agent) },
      }),
    );
    yield* print(started, json, ({ threadId, path }) => `thread: ${threadId}\npath: ${path}`);
  }),
).pipe(Command.withDescription("スレッドを始める"));

const threadSend = Command.make(
  "send",
  {
    thread: threadId,
    text: Argument.String("text").pipe(Argument.withDescription("メッセージ（- なら標準入力から読む）")),
    json,
  },
  Effect.fnUntraced(function* ({ thread, text, json }) {
    const message = text === "-" ? yield* readStdin : text;
    if (message.trim() === "") return yield* new HrmkError({ message: "メッセージが空です" });
    const sent = yield* ask((server) =>
      server.sendMessage({ params: { threadId: thread }, payload: { text: message } }),
    );
    yield* print(sent, json, ({ thread }) => showThreads([thread]));
  }),
).pipe(Command.withDescription("スレッドにメッセージを送る。実行中なら、そのターンが終わるまでキューで待つ"));

const threadRead = Command.make(
  "read",
  {
    thread: threadId,
    last: last("表示するメッセージの数", 10),
    json,
  },
  ({ thread, last, json }) =>
    Effect.flatMap(
      ask((server) => server.readThread({ params: { threadId: thread }, query: { last } })),
      (read) => print(read, json, ({ thread, messages }) => showConversation(thread, messages)),
    ),
).pipe(Command.withDescription("スレッドの最近のメッセージを表示する"));

export const hrmk = Command.make("hrmk").pipe(
  Command.withDescription("hiramake のプロジェクト、ワークツリー、スレッドを操作する"),
  Command.withSubcommands([
    instructions,
    status,
    Command.make("project").pipe(
      Command.withDescription("プロジェクト"),
      Command.withSubcommands([projectList]),
      Command.provide(Server.layer),
    ),
    Command.make("worktree").pipe(
      Command.withDescription("ワークツリー"),
      Command.withSubcommands([worktreeList, worktreeCreate, worktreeDiscard]),
      Command.provide(Server.layer),
    ),
    Command.make("thread").pipe(
      Command.withDescription("スレッド"),
      Command.withSubcommands([threadList, threadStart, threadSend, threadRead]),
      Command.provide(Server.layer),
    ),
  ]),
);
