import {
  defaultSettings,
  type Elicitation,
  formatForwardedReply,
  formatQuote,
  type PendingApproval,
  type UsageStop,
} from "@hiramake/protocol";
import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { sampleImage, sampleLog } from "../../fixtures/attachments";
import { threadCommandsFailingLayer, threadCommandsLayer, threadCommandsPendingLayer } from "../../fixtures/commands";
import { branchFile, gitLayer, makeGitStatus } from "../../fixtures/git";
import { liveThreadsLayer, liveThreadsLoadingLayer, liveThreadsReplayLayer } from "../../fixtures/live";
import { leadTimeline, makeProjectThread, sampleProject, sampleProjectWorkspace } from "../../fixtures/projects";
import { sampleOutputPreview } from "../../fixtures/toolOutputs";
import {
  approval,
  assistantMessage,
  at,
  claudeProps,
  contextCompacted,
  delegateTurn,
  errorNotice,
  FIXTURE_CWD,
  makeThread,
  mcpServersUnavailable,
  sampleProviderCatalog,
  sampleWorkspace,
  sessionRebuilt,
  subagentTurn,
  thinking,
  toolCall,
  turnFiles,
  turnSummary,
  typicalTurn,
  usageNote,
  userMessage,
} from "../../fixtures/workspace";
import type { TimelineItem } from "../../state/Timeline";
import { threadProjectOf } from "../project/lib/threadProject";
import { ApprovalCardNoDeps } from "./ApprovalCard";
import { ApprovalCardMessage } from "./lib/ApprovalCardModel";
import { ThreadPanelMessage } from "./lib/ThreadPanelModel";
import { threadNames } from "./lib/threadNames";
import { ThreadPanelNoDeps } from "./ThreadPanel";

const file = (rel: string) => `${FIXTURE_CWD}/${rel}`;
const antigravityCatalog = sampleProviderCatalog.find((e) => e.provider === "antigravity") ?? null;
const antigravityProps = {
  ...claudeProps,
  agentSettings: defaultSettings.agents.antigravity,
  providerCatalog: antigravityCatalog,
};

const runningProps = {
  thread: makeThread({ status: "running", activeTurnId: "turn-1" }),
  connected: true,
  focused: true,
  ...claudeProps,
};

const usageStop: UsageStop = { lines: [{ window: "fiveHour", remaining: 10 }], resume: false, reached: null };
const usageReached = { _tag: "Reached", window: "fiveHour", remaining: 10, resetsAt: null } as const;
const usageStopped: UsageStop = {
  ...usageStop,
  // Always 2 hours and 14 minutes from now.
  reached: { ...usageReached, resetsAt: new Date(Date.now() + 134 * 60_000).toISOString(), at: at(5) },
};

/** A thread of a project: its lead, or one that the lead asked for something. */
const projectProps = (threadId: string, overrides: Parameters<typeof sampleProject>[0] = {}) => {
  const project = sampleProject({
    actions: [
      {
        actionId: "a1",
        batch: "turn-1",
        note: "指示を更新して次のページに進めます",
        summary: "プロジェクトの指示に追記する",
        reason: "設定の行を共通の部品でそろえるため",
        action: {
          _tag: "UpdateProject",
          patch: {},
          appendInstructions: "設定の行は、必ず共通の部品で書く。",
        },
        decision: null,
        outcome: null,
        notified: false,
      },
    ],
    ...overrides,
  });
  const workspace = sampleProjectWorkspace(project);
  const thread = workspace.threads.get(threadId)!;
  return { thread, connected: true, ...claudeProps, project: threadProjectOf(workspace, thread, true) };
};

/** One field of each kind. */
const issueForm: Elicitation = {
  server: "linear",
  message: "課題を作成します。足りない項目を入力してください。",
  fields: [
    {
      name: "team",
      label: "チーム",
      description: null,
      required: true,
      input: {
        _tag: "Choice",
        options: [
          { value: "app", label: "アプリ" },
          { value: "infra", label: "インフラ" },
        ],
        initial: "app",
      },
    },
    {
      name: "labels",
      label: "ラベル",
      description: "課題の種類",
      required: false,
      input: {
        _tag: "Choices",
        options: [
          { value: "bug", label: "不具合" },
          { value: "ux", label: "使い勝手" },
          { value: "docs", label: "ドキュメント" },
        ],
        minItems: null,
        maxItems: 2,
        initial: ["bug"],
      },
    },
    {
      name: "reporter",
      label: "報告者",
      description: null,
      required: true,
      input: { _tag: "Text", format: "email", minLength: null, maxLength: null, initial: "hiramake" },
    },
    {
      name: "estimate",
      label: "見積もり",
      description: "ポイント",
      required: false,
      input: { _tag: "Number", integer: true, minimum: 1, maximum: 8, initial: null },
    },
    {
      name: "due",
      label: "期限",
      description: null,
      required: false,
      input: { _tag: "Text", format: "date", minLength: null, maxLength: null, initial: "2026-12-31" },
    },
    {
      name: "notify",
      label: "担当者に通知しますか？",
      description: null,
      required: true,
      input: { _tag: "YesNo", initial: null },
    },
  ],
  url: null,
};

const longMarkdown = [
  "## 変更内容のまとめ",
  "",
  "サイドバーの描画を見直し、長いリポジトリ名・ブランチ名・スレッドタイトルがすべて省略表示されるようにしました。",
  "",
  "### 主な変更",
  "",
  "1. `repositoryLabel` と `worktreeLabel` に `text-overflow: ellipsis` を追加",
  "2. ホバー時に `title` 属性でフルパスを表示",
  "3. 未承認の数を示すバッジが押し出されないよう `flexShrink: 0` を指定",
  "",
  "```ts",
  "repositoryLabel: {",
  '  overflow: "hidden",',
  '  textOverflow: "ellipsis",',
  '  whiteSpace: "nowrap",',
  "},",
  "```",
  "",
  "> 注意: Windows のパス区切りでは `basenameOf` の結果が変わるため、別途確認が必要です。",
  "",
  "詳しくは [StyleX のドキュメント](https://stylexjs.com) を参照してください。",
].join("\n");

const codeMarkdown = [
  "`bun` を入れてから、次のコマンドで起動します。",
  "",
  "```bash",
  "# 依存を入れて、開発用のアプリを起動",
  "bun install",
  "bun run dev",
  "```",
  "",
  "起動すると、こう表示されます。",
  "",
  "```",
  "hiramake listening on http://localhost:4101",
  "```",
  "",
  "テストは `bun run test` で走らせます。1 つだけなら `bun test apps/web/test/components/timeline.test.ts apps/web/test/components/thread-panel.test.ts` です。[`bun test` の説明](https://bun.com/docs/cli/test) も参照してください。",
  "",
  "1. 一覧を書き出します。",
  "",
  "   ```",
  ...Array.from({ length: 24 }, (_, i) => `   src/rows/Row${i + 1}.ts ${"x".repeat((i * 37) % 120)}`),
  "   ```",
].join("\n");

const gitPrompt = [
  "# コミットしてプッシュ",
  "## 目的\n現在の作業内容を、意味のある単位でコミットし、プッシュする。",
  `## ルール\n${"- 意味のある単位でコミットを分ける。無関係な変更は別のコミットにし、各コミットの目的を1つに絞る。\n".repeat(8)}`,
  "## 報告\n作成したコミットと、プッシュした先を簡潔に報告する。",
].join("\n\n");

/** How many ms the pieces of `replyFrames` are apart. */
const REPLY_PACE = 80;

/** A question, what the agent looks at first, and its answer, some characters at a time. */
const replyFrames = (): ReadonlyArray<ReadonlyArray<TimelineItem>> => {
  const summary = turnSummary({ id: "reply-5", durationMs: 42_000 });
  const changes = turnFiles([
    branchFile("apps/desktop/src/Sidebar.ts", "modified", 24, 9),
    branchFile("apps/desktop/src/SidebarRow.ts", "added", 61, 0),
    branchFile("apps/desktop/test/ui/sidebar.test.ts", "modified", 18, 2),
    ...Array.from({ length: 7 }, (_, i) => branchFile(`apps/desktop/src/rows/Row${i + 1}.ts`, "modified", 2, 2)),
  ]);
  const items = [
    userMessage("サイドバーの変更をまとめて", { id: "reply-1" }),
    toolCall("Read", { file_path: file("apps/desktop/src/Sidebar.ts") }, { id: "reply-2", output: "…" }),
    toolCall("Bash", { command: "git diff" }, { id: "reply-3", output: "…" }),
  ];
  const answer = [longMarkdown, longMarkdown, longMarkdown].join("\n\n");
  const step = 12;
  const written = [
    ...items,
    assistantMessage(answer, {
      id: "reply-4",
      at: new Date(Date.parse(at(5)) + Math.floor(answer.length / step) * REPLY_PACE).toISOString(),
    }),
  ];
  return [
    items.slice(0, 1),
    items,
    ...Array.from({ length: Math.ceil(answer.length / step) }, (_, i) => [
      ...items,
      assistantMessage(answer.slice(0, (i + 1) * step), {
        id: "reply-4",
        streaming: (i + 1) * step < answer.length,
        // Its pieces come in by when each was there.
        at: new Date(Date.parse(at(5)) + i * REPLY_PACE).toISOString(),
      }),
    ]),
    // The server tells which files changed a moment after the turn is over.
    ...Array.from({ length: 5 }, () => [...written, summary]),
    [...written, { ...summary, changes }],
  ];
};

/** A turn in which the agent says in a line what it does next, over and over, and then answers. */
const noteFrames = (): ReadonlyArray<ReadonlyArray<TimelineItem>> => {
  const frames: Array<ReadonlyArray<TimelineItem>> = [];
  const items: Array<TimelineItem> = [userMessage("テストが落ちている原因を調べて直して", { id: "notes-ask" })];
  const hold = (count: number) => frames.push(...Array.from({ length: count }, () => [...items]));
  const now = () => new Date(Date.parse(at(5)) + frames.length * REPLY_PACE).toISOString();
  const say = (id: string, text: string) => {
    const index = items.length;
    for (let length = 6; length < text.length + 6; length += 6) {
      items[index] = assistantMessage(text.slice(0, length), { id, streaming: length < text.length, at: now() });
      hold(1);
    }
  };
  const run = (id: string, name: string, input: object) => {
    const index = items.length;
    const startedAt = now();
    items[index] = toolCall(name, input, { id, status: "running", startedAt, at: startedAt });
    hold(8);
    items[index] = toolCall(name, input, { id, output: "…", startedAt, at: now() });
    hold(3);
  };
  hold(4);
  say("notes-1", "まず失敗しているテストを動かして、内容を確認します。");
  run("notes-1a", "Bash", { command: "bun test timeline.test.ts" });
  say(
    "notes-2",
    "1 秒のずれで落ちています。`at()` がどこで時刻を作っているかを調べてから、`Timeline.ts` の側で丸めているかも確かめます。",
  );
  run("notes-2a", "Grep", { pattern: "Date.now", path: file("src") });
  run("notes-2b", "Read", { file_path: file("src/fixtures/workspace.ts") });
  say("notes-3", "原因はフィクスチャの時計でした。固定の時刻に変えます。");
  run("notes-3a", "Edit", { file_path: file("src/fixtures/workspace.ts"), old_string: "Date.now()", new_string: "0" });
  say("notes-4", "同じ書き方がほかに 2 か所あったので、そちらも直します。");
  run("notes-4a", "Edit", { file_path: file("src/fixtures/git.ts"), old_string: "Date.now()", new_string: "0" });
  say("notes-5", "最後に、全体のテストで確かめます。");
  run("notes-5a", "Bash", { command: "bun run test" });
  say(
    "notes-reply",
    "落ちていたのは、フィクスチャの時刻が実行のたびに変わっていたためです。\n\n- `workspace.ts` と `git.ts` の 3 か所を、固定の時刻に変えました。\n- 全体のテストが通ることを確かめました。",
  );
  items.push(turnSummary({ id: "notes-summary", durationMs: 24_000 }));
  hold(1);
  return frames;
};

/** The agent makes its plan, a step at a time, goes through it, and then answers. */
const planFrames = (): ReadonlyArray<ReadonlyArray<TimelineItem>> => {
  const steps = ["文言を集める", "用語を揃える", "画面ごとに直す", "テストを直す"];
  const ask = userMessage("アプリ全体の日本語の文言を見直して", { id: "plan-1" });
  const planOf = (count: number, running: number) =>
    toolCall(
      "TodoWrite",
      {
        todos: steps.slice(0, count).map((content, index) => ({
          content,
          status: index < running ? "completed" : index === running ? "in_progress" : "pending",
        })),
      },
      { id: `plan-2-${count}-${running}` },
    );
  const plans = [
    ...steps.map((_, index) => planOf(index + 1, -1)),
    ...Array.from({ length: steps.length + 1 }, (_, running) => planOf(steps.length, running)),
  ];
  return [
    [ask],
    ...plans.map((_, index) => [ask, ...plans.slice(0, index + 1)]),
    [ask, ...plans, assistantMessage("文言を見直しました。用語は 12 か所で揃えています。", { id: "plan-3" })],
  ];
};

const queuedMessages = [
  { messageId: "q1", text: "終わったら README も更新して。".repeat(6), attachments: [] },
  { messageId: "q2", text: "この画面も同じように直して", attachments: [sampleImage] },
];

const git = gitLayer({ status: makeGitStatus(FIXTURE_CWD) });

/** A timeline with `items`, the thread's Commands and its folder's git status. */
const withItems = (items: ReadonlyArray<TimelineItem>, commands: typeof threadCommandsLayer = threadCommandsLayer) =>
  Layer.mergeAll(
    commands,
    liveThreadsLayer(() => items),
    git,
  );

const delegateThreads = delegateTurn().threads;

const delegatesProps = {
  ...claudeProps,
  connected: true,
  focused: true,
  thread: makeThread({ model: "opus", delegates: ["d1", "d2"] }),
  delegates: delegateThreads,
};

/** Each delegate's timeline, and that of the thread they work for. */
const withDelegates = Layer.mergeAll(
  threadCommandsLayer,
  liveThreadsLayer((threadId) => delegateTurn().timelines[threadId] ?? []),
  git,
);

export const ThreadPanelCases = Case.make(ThreadPanelNoDeps, {
  empty: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: withItems([]),
  },
  loading: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: Layer.mergeAll(threadCommandsLayer, liveThreadsLoadingLayer, git),
  },
  typical: {
    props: {
      thread: makeThread({ model: "claude-opus-5-5", effort: "high" }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems(typicalTurn()),
  },
  attachments: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("この画面とログを見て原因を調べて", { attachments: [sampleImage, sampleLog] }),
      assistantMessage("ログを確認します。"),
      userMessage("", { attachments: [sampleImage] }),
    ]),
  },
  /** Messages that start with a skill, one with a name that is longer than the card is wide. */
  skill: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("/code-review サイドバーの変更を見て。\n特に省略表示のあたり。", { id: "skill-1" }),
      assistantMessage("変更を確認しました。問題はありません。", { id: "skill-2" }),
      userMessage("/simplify", { id: "skill-3" }),
      assistantMessage("重複していた処理をまとめました。", { id: "skill-4" }),
      userMessage(`/${"long-skill-name-".repeat(8)}end を実行`, { id: "skill-5" }),
    ]),
  },
  /** A git action's prompt, by its name only. */
  gitAction: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: withItems([
      ...typicalTurn(),
      userMessage(gitPrompt, { gitAction: "commitAndPush" }),
      assistantMessage("1 件のコミットを作成し、`origin/feat` にプッシュしました。"),
    ]),
  },
  /** A message that the agent of another thread sent. */
  fromAgent: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("`apps/server` のログイン処理をレビューして、問題があれば報告してください。", { fromThread: "t0" }),
      assistantMessage("確認しました。問題はありません。"),
    ]),
  },
  /** A message that the user had an agent in another app send. */
  fromApp: {
    props: { thread: makeThread({ model: "claude-opus-5-5" }), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("ログイン画面のテストを追加してください。", { fromApp: "Codex" }),
      assistantMessage("テストを 3 件追加しました。すべて成功しています。"),
      userMessage(gitPrompt, { gitAction: "commitAndPush", fromApp: "Codex" }),
      assistantMessage("1 件のコミットを作成し、`origin/feat` にプッシュしました。"),
    ]),
  },
  /** Threads that messages name, one of them gone, and a reply that was forwarded from one. */
  threads: {
    props: { thread: makeThread(), connected: true, ...claudeProps, threads: threadNames(sampleWorkspace()) },
    layer: withItems([
      userMessage("@thread:t-feat と @thread:t-deleted の方針に合わせて、 @model:claude/opus にレビューしてもらって"),
      assistantMessage("2 つのスレッドを読みました。"),
      userMessage(
        `${formatQuote(formatForwardedReply("t-fix", "## 原因\n\n`webglcontextlost` を無視していました。\n\n- コンテキストを作り直す\n- その間は最後の画面を残す"))}\n\nこの直し方で、こちらのブランチにも影響はありますか？`,
      ),
      assistantMessage("影響はありません。こちらでは描画の順番だけを変えています。"),
      userMessage(formatQuote(formatForwardedReply("t-deleted", longMarkdown))),
    ]),
  },
  /** Commands and code to copy: with a language or none, longer than a block is high, in a list, and in a line. */
  code: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([userMessage("起動とテストのしかたを教えて"), assistantMessage(codeMarkdown)]),
  },
  /** Comments on passages of the reply. */
  commented: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("サイドバーの変更をまとめて", { id: "commented-1" }),
      assistantMessage(longMarkdown, { id: "commented-2" }),
      userMessage(
        "> ホバー時に title 属性でフルパスを表示\n\nツールチップにできますか？\n\n> 別途確認が必要です。\n\nこれは今回やらなくて大丈夫です。",
        { id: "commented-3" },
      ),
    ]),
  },
  streaming: {
    props: runningProps,
    layer: withItems([
      userMessage("テストが落ちている原因を調べて"),
      thinking("Let me run the failing test first to see the error message.", { streaming: false }),
      toolCall("Bash", { command: "bun test apps/desktop/test/ui/timeline.test.ts" }, { status: "running" }),
      assistantMessage("テストを実行して失敗の内容を確認しています。原因は", { streaming: true }),
    ]),
  },
  /** An answer that is written out over some seconds, until it is longer than the timeline is high. */
  replying: {
    props: runningProps,
    layer: Layer.mergeAll(threadCommandsLayer, git, liveThreadsReplayLayer(replyFrames(), REPLY_PACE)),
  },
  /** What the agent says between its steps goes by, and is folded away as it answers. */
  notes: {
    props: runningProps,
    layer: Layer.mergeAll(threadCommandsLayer, git, liveThreadsReplayLayer(noteFrames(), REPLY_PACE)),
  },
  /** Between two messages, on its way through a run of steps. */
  working: {
    props: runningProps,
    layer: withItems([
      userMessage("テストが落ちている原因を調べて"),
      assistantMessage("まず失敗しているテストを確認します。"),
      thinking("Let me run the failing test first to see the error message."),
      toolCall("Read", { file_path: file("apps/desktop/test/ui/timeline.test.ts") }, { output: "…" }),
      assistantMessage("原因の見当がついたので、もう一度実行します。", { at: at(20) }),
      thinking("The fixture's clock is off by one second.", { at: at(22) }),
      toolCall("Bash", { command: "bun test apps/desktop/test/ui/timeline.test.ts" }, { status: "running" }),
    ]),
  },
  /** Subagents at work, one that is done and one that failed. */
  subagents: { props: runningProps, layer: withItems(subagentTurn()) },
  /** The thread of a subagent, in place of the thread's own. */
  subagentThread: {
    props: runningProps,
    messages: [ThreadPanelMessage.OpenedSubagent({ toolUseId: "agent-draws" })],
    layer: withItems(subagentTurn()),
  },
  /** The thread of one that failed, once its turn is over. */
  subagentFailed: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    messages: [ThreadPanelMessage.OpenedSubagent({ toolUseId: "agent-docs" })],
    layer: withItems([
      ...subagentTurn().map((item) =>
        item._tag === "ToolCall" && item.status === "running" ? { ...item, status: "interrupted" as const } : item,
      ),
      turnSummary({ status: "interrupted" }),
    ]),
  },
  /** More subagents than there is room for, with long names, next to a plan. */
  subagentsMany: {
    props: runningProps,
    layer: withItems([
      ...subagentTurn(),
      toolCall("TodoWrite", { todos: [{ content: "調査の結果をまとめる", status: "in_progress" }] }),
      ...Array.from({ length: 12 }, (_, i) =>
        toolCall(
          "Agent",
          { description: `${i + 1} 番目の調査。`.repeat(6), subagent_type: "general-purpose" },
          { status: "running" },
        ),
      ),
    ]),
  },
  /** Two delegates at work, for whom the agent's turn is over, one that is done, one that failed and one stopped. */
  delegates: {
    props: delegatesProps,
    layer: withDelegates,
  },
  /** One delegate at work, which asks for approval. */
  delegateAsks: {
    props: {
      ...claudeProps,
      connected: true,
      thread: makeThread({ model: "opus", delegates: ["d1"] }),
      delegates: [{ ...delegateThreads[0]!, pendingApprovals: [approval("Bash", { command: "bun run test" })] }],
    },
    layer: withDelegates,
  },
  /** The thread of a delegate, in place of the thread's own. */
  delegateThread: {
    props: delegatesProps,
    messages: [ThreadPanelMessage.OpenedDelegate({ threadId: "d1" })],
    layer: withDelegates,
  },
  /** On the second step of its plan. */
  plan: {
    props: runningProps,
    layer: withItems([
      userMessage("アプリ全体の日本語の文言を見直して"),
      assistantMessage("画面ごとに順番に直していきます。"),
      toolCall("TodoWrite", {
        todos: [
          { content: "Update Japanese copy in macOS app", status: "completed" },
          { content: "Update Japanese copy in web UI", status: "in_progress" },
          { content: "Update Japanese copy in server and CLI", status: "pending" },
          { content: "Update tests and run test suites", status: "pending" },
        ],
      }),
      toolCall("Read", { file_path: file("apps/web/src/components/app/Sidebar.ts") }, { status: "running" }),
    ]),
  },
  /** A plan that the agent goes through, until it is done and its card goes. */
  planGoingOn: {
    props: runningProps,
    layer: Layer.mergeAll(threadCommandsLayer, git, liveThreadsReplayLayer(planFrames(), "1000 millis")),
  },
  /** A plan with every kind of step, and more of them than there is room for. */
  planLong: {
    props: {
      ...runningProps,
      thread: makeThread({ provider: "antigravity", status: "running", activeTurnId: "turn-1", queuedMessages }),
    },
    layer: withItems([
      userMessage("ログイン処理を作り直して"),
      toolCall("update_steps", {
        steps: [
          ...Array.from({ length: 8 }, (_, i) => ({ title: `API ${i + 1} を移す`, status: "done" })),
          { title: "古いセッションを移す", status: "skipped" },
          { title: "外部サービスの設定を確かめる", status: "failed" },
          { title: "トークンの検査を新しいサービスに分ける。".repeat(8), status: "in_progress" },
          ...Array.from({ length: 6 }, (_, i) => ({ title: `画面 ${i + 1} を移す`, status: "pending" })),
        ],
      }),
      toolCall("run_command", { CommandLine: "bun test" }, { status: "running" }),
    ]),
  },
  longContent: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      userMessage(
        "とても長いメッセージ。".repeat(40) + "\n\n改行も含みます。\nそして非常に長い単語: " + "a".repeat(200),
      ),
      toolCall("Bash", { command: "git log --oneline -n 2000" }, sampleOutputPreview),
      assistantMessage(longMarkdown),
      turnSummary({
        costUsd: 1.2345,
        durationMs: 312_000,
        changes: { files: 4, additions: 128, deletions: 36, list: null },
      }),
    ]),
  },
  /** Two messages wait for the turn that runs. */
  queued: {
    props: {
      thread: makeThread({ status: "running", activeTurnId: "turn-1", turnStartedAt: at(3), queuedMessages }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([
      userMessage("テストが落ちている原因を調べて"),
      toolCall("Bash", { command: "bun test" }, { output: "…" }),
      userMessage("先に型エラーも見て"),
      toolCall("Bash", { command: "bun run typecheck" }, { status: "running" }),
    ]),
  },
  /** The turn before them was interrupted. */
  queueHeld: {
    props: { thread: makeThread({ queuedMessages }), connected: true, ...claudeProps },
    layer: withItems([userMessage("全ファイルをリファクタして"), turnSummary({ status: "interrupted" })]),
  },
  approvalBash: {
    props: {
      thread: makeThread({
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [
          approval(
            "Bash",
            { command: "bun update --latest", description: "Update all dependencies" },
            {
              reason: "This command modifies bun.lock",
            },
          ),
        ],
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([userMessage("依存関係を更新して"), thinking("I need to run bun update.")]),
  },
  approvalEdit: {
    props: {
      thread: makeThread({
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [
          approval("Edit", {
            file_path: file("apps/desktop/src/renderer/sharedStyles.ts"),
            old_string: "backgroundColor: colors.accent,",
            new_string: "backgroundColor: colors.success,",
          }),
        ],
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([userMessage("ボタンの色を変えて")]),
  },
  approvalOptions: {
    props: {
      thread: makeThread({
        provider: "antigravity",
        model: "gemini-4-neon-high",
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [
          approval(
            "run_command",
            { CommandLine: "bun run build", Cwd: FIXTURE_CWD },
            {
              options: [
                { id: "once", label: "今回のみ許可", kind: "allow_once" },
                { id: "always", label: "`bun run` を常に許可", kind: "allow_always", description: "このセッション内" },
                { id: "reject", label: "拒否", kind: "reject_once" },
              ],
            },
          ),
        ],
      }),
      connected: true,
      ...antigravityProps,
    },
    layer: withItems([userMessage("ビルドして")]),
  },
  askQuestion: {
    props: {
      thread: makeThread({
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [
          approval("AskUserQuestion", {
            questions: [
              {
                question: "設定はどこに保存しますか？",
                header: "保存先",
                multiSelect: false,
                options: [
                  { label: "サーバー", description: "全デバイスで共有されます" },
                  {
                    label: "ローカル",
                    description: "この端末だけに保存されます",
                    preview: "~/.hiramake/settings.json",
                  },
                ],
              },
              {
                question: "どの項目を含めますか？",
                header: "項目",
                multiSelect: true,
                options: [{ label: "テーマ" }, { label: "フォントサイズ" }, { label: "ショートカット" }],
              },
            ],
          }),
        ],
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([userMessage("設定画面を作って")]),
  },
  elicitationForm: {
    props: {
      thread: makeThread({
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [approval("linear", {}, { elicitation: issueForm })],
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([userMessage("この不具合を Linear に登録して")]),
  },
  elicitationConfirm: {
    props: {
      thread: makeThread({
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [
          approval(
            "postgres",
            {},
            {
              elicitation: {
                server: "postgres",
                message: "本番の users テーブルから 1,204 行を削除します。\n続けますか？",
                fields: [],
                url: null,
              },
            },
          ),
        ],
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([userMessage("古いユーザーを消して")]),
  },
  elicitationPage: {
    props: {
      thread: makeThread({
        status: "running",
        activeTurnId: "turn-1",
        pendingApprovals: [
          approval(
            "payments",
            {},
            {
              elicitation: {
                server: "payments",
                message: "このアカウントへのアクセスを許可してください。",
                fields: [],
                url: "https://connect.example.com/oauth/authorize?client_id=hiramake&state=3f6c1a5e9b7d4c02",
              },
            },
          ),
        ],
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([userMessage("先月の売上を集計して")]),
  },
  mcpServersUnavailable: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("Linear の課題を一覧にして"),
      mcpServersUnavailable(),
      assistantMessage("Linear に接続できないため、一覧を取得できませんでした。"),
    ]),
  },
  turnFailed: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("デプロイして"),
      toolCall("Bash", { command: "wrangler deploy" }, { status: "error", output: "✘ [ERROR] Not logged in." }),
      turnSummary({ status: "error", error: "Provider process exited with code 1", costUsd: null }),
      errorNotice("Connection to the provider was lost. Retrying in 5s…"),
    ]),
  },
  interrupted: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      userMessage("全ファイルをリファクタして"),
      turnSummary({
        status: "interrupted",
        durationMs: 4_200,
        changes: turnFiles([
          branchFile("apps/desktop/src/Sidebar.ts", "modified", 24, 9),
          branchFile("apps/desktop/src/SidebarRow.ts", "added", 61, 0),
        ]),
      }),
    ]),
  },
  sessionRebuilt: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([...typicalTurn(), userMessage("続きをお願い"), sessionRebuilt(), assistantMessage("続けます。")]),
  },
  contextCompacted: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      ...typicalTurn(),
      userMessage("続きをお願い"),
      contextCompacted(),
      assistantMessage("続けます。"),
    ]),
  },
  usageStopWatching: {
    props: { ...runningProps, thread: { ...runningProps.thread, usageStop } },
    layer: withItems(typicalTurn()),
  },
  usageStopWrappingUp: {
    props: { ...runningProps, thread: { ...runningProps.thread, usageStop: usageStopped } },
    layer: withItems([...typicalTurn(), usageNote(usageReached)]),
  },
  usageStopped: {
    props: { thread: makeThread({ usageStop: usageStopped }), connected: true, ...claudeProps },
    layer: withItems([
      ...typicalTurn(),
      usageNote(usageReached),
      assistantMessage("一覧の描画までできています。続きは `Sidebar.ts` の並べ替えからです。"),
    ]),
  },
  usageStopResumes: {
    props: { thread: makeThread({ usageStop: { ...usageStopped, resume: true } }), connected: true, ...claudeProps },
    layer: withItems([
      ...typicalTurn(),
      usageNote(usageReached),
      usageNote({ _tag: "Reset", window: "fiveHour" }),
      usageNote({ _tag: "Continued" }),
    ]),
  },
  usageLimitReached: {
    props: {
      thread: makeThread({
        usageStop: {
          lines: [],
          resume: false,
          reached: {
            window: "fiveHour",
            remaining: 0,
            resetsAt: new Date(Date.now() + 95 * 60_000).toISOString(),
            at: at(5),
          },
        },
      }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems(typicalTurn()),
  },
  projectLead: { props: projectProps("lead"), layer: withItems(leadTimeline()) },
  projectPaused: { props: projectProps("lead", { paused: "user" }), layer: withItems(leadTimeline()) },
  projectPausedByUsage: {
    props: {
      ...projectProps("lead", { paused: "usage" }),
      project: {
        ...projectProps("lead", { paused: "usage" }).project!,
        usagePause: { resetsAt: new Date(Date.now() + 95 * 60_000).toISOString(), resumes: true },
      },
    },
    layer: withItems(leadTimeline()),
  },
  // Nothing proposed is started yet, so all of it can be at once.
  projectProposed: {
    props: projectProps("lead", {
      threads: [
        makeProjectThread({ itemId: "i-general" }),
        makeProjectThread({ itemId: "i-docs", title: "README の画面の説明を直す" }),
      ],
    }),
    layer: withItems(leadTimeline()),
  },
  projectMember: {
    props: projectProps("t-general"),
    layer: withItems([
      userMessage("設定の「一般」を新しい部品に置き換えてください。見た目は変えません。", {
        id: "request",
        fromThread: "lead",
        request: { doneWhen: "今のテストがすべて通り、画面の見た目が変わらない" },
      }),
      assistantMessage("置き換えました。テストは 214 件すべて通っています。"),
      userMessage("`ColorRow` は元のままにしてください。", { id: "word", fromThread: "lead" }),
    ]),
  },
  sendFailed: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    messages: [ThreadPanelMessage.FailedAction({ message: "このスレッドではすでにターンが実行中です" })],
    layer: withItems(typicalTurn(), threadCommandsFailingLayer("このスレッドではすでにターンが実行中です")),
  },
  disconnected: {
    props: { thread: makeThread(), connected: false, ...claudeProps },
    layer: withItems(typicalTurn()),
  },
  archived: {
    props: { thread: makeThread(), connected: true, archived: true, ...claudeProps },
    layer: withItems(typicalTurn()),
  },
  hiddenModel: {
    props: {
      thread: makeThread({ model: "claude-opus-5-5" }),
      connected: true,
      ...claudeProps,
      agentSettings: {
        permissionMode: "default",
        defaultModel: null,
        defaultEffort: null,
        visibleModels: ["sonnet", "haiku"],
      },
      providerCatalog: claudeProps.providerCatalog,
    },
    layer: withItems(typicalTurn()),
  },
  antigravity: {
    props: {
      thread: makeThread({ provider: "antigravity", model: null }),
      connected: true,
      ...antigravityProps,
    },
    layer: withItems([userMessage("こんにちは"), assistantMessage("Hello from Antigravity")]),
  },
});

/** A card on its own, whose answer never arrives. */
const approvalCard = (pending: PendingApproval, messages: ReadonlyArray<ApprovalCardMessage> = []) => ({
  props: { threadId: "t1", cwd: FIXTURE_CWD, approval: pending, connected: true },
  messages,
  layer: threadCommandsPendingLayer,
});

export const ApprovalCardCases = Case.make(ApprovalCardNoDeps, {
  resolving: approvalCard(approval("Bash", { command: "bun update" }, { requestId: "req-resolving" }), [
    ApprovalCardMessage.ClickedApproval({ decision: "allow" }),
  ]),
  reason: approvalCard(approval("Bash", { command: "bun update" }, { requestId: "req-reason" }), [
    ApprovalCardMessage.ClickedWriteReason(),
    ApprovalCardMessage.UpdatedDenyReason({ value: "bun.lock は変えないでください" }),
  ]),
  rawJson: approvalCard(
    approval("Bash", { command: "bun test", cwd: "/tmp/elsewhere", timeout: 120_000 }, { requestId: "req-raw" }),
    [ApprovalCardMessage.ToggledRaw()],
  ),
  write: approvalCard(
    approval(
      "Write",
      {
        file_path: `${FIXTURE_CWD}/apps/web/src/components/thread/lib/approvalTitle.ts`,
        content: 'export const title = "Run this command?";\n\nexport const wait = 120;\n',
      },
      { requestId: "req-write" },
    ),
  ),
  unknownTool: approvalCard(
    approval("mcp__linear__create_issue", { team: "app", title: "ボタンの色" }, { requestId: "req-unknown" }),
  ),
  longOptions: approvalCard(
    approval(
      "Bash",
      {
        command:
          "find apps packages -name '*.test.ts' -not -path '*/node_modules/*' -print0 | xargs -0 grep -l 'ApprovalCard' | sort | uniq > /tmp/approval-tests.txt",
        description: "Find the tests of the approval card",
      },
      {
        requestId: "req-long",
        options: [
          { id: "once", label: "今回のみ許可", kind: "allow_once" },
          {
            id: "always",
            label:
              "`find apps packages -name` と `xargs -0 grep -l` で始まるコマンドを、このプロジェクトのすべてのスレッドで常に許可",
            kind: "allow_always",
            description: "Bash(find:*), Bash(xargs:*)",
          },
          { id: "reject", label: "拒否", kind: "reject_once" },
          { id: "never", label: "常に拒否", kind: "reject_always" },
        ],
      },
    ),
  ),
});
