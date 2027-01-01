/**
 * Builders for workspace and thread state, shared by `*.cases.ts` (the
 * workbench) and tests. Every builder takes overrides, so a fixture states
 * only what makes it different.
 */
import {
  type GitBranchFile,
  defaultSettings,
  defaultRepositoryCommands,
  type Delegate,
  emptyWorkspace,
  type FoundThread,
  type PendingApproval,
  type RepositoryState,
  type ProviderCatalogEntry,
  type ThreadState,
  type UsageNote,
  type WorkspaceState,
  type WorktreeState,
} from "@hiramake/protocol";
import { mentionableModels } from "../components/thread/lib/modelMenu";
import type {
  AssistantMessageItem,
  DelegateItem,
  ErrorNoticeItem,
  McpServersUnavailableItem,
  SessionRebuiltItem,
  ContextCompactedItem,
  ThinkingItem,
  TimelineItem,
  ToolCallItem,
  TurnFiles,
  TurnSummaryItem,
  UsageNoteItem,
  UserMessageItem,
} from "../state/Timeline";

export const FIXTURE_HOME = "/Users/me";
export const FIXTURE_CWD = `${FIXTURE_HOME}/src/hiramake`;

/** A fixed clock: `at(3)` is three seconds past the fixture epoch. */
export const at = (seconds: number): string => new Date(Date.UTC(2026, 11, 13, 10) + seconds * 1000).toISOString();

let nextId = 0;
const id = (prefix: string): string => `${prefix}-${++nextId}`;

/** Its id is its folder. */
export const makeRepository = (cwd: string, overrides: Partial<RepositoryState> = {}): RepositoryState => ({
  repositoryId: cwd,
  cwd,
  name: null,
  branch: "main",
  commands: defaultRepositoryCommands,
  icon: null,
  addedSeq: 1,
  removed: false,
  ...overrides,
});

/** Its id is its folder. */
export const makeWorktree = (
  path: string,
  repositoryId: string,
  branch: string,
  overrides: Partial<WorktreeState> = {},
): WorktreeState => ({
  worktreeId: path,
  repositoryId,
  path,
  branch,
  title: null,
  setup: null,
  createdSeq: 2,
  removed: false,
  ...overrides,
});

export const makeWorkspace = (overrides: Partial<WorkspaceState> = {}): WorkspaceState => ({
  ...emptyWorkspace,
  ...overrides,
});

export const sampleProviderCatalog: ReadonlyArray<ProviderCatalogEntry> = [
  {
    provider: "claude",
    permissionModes: [{ id: "default", name: "Manual" }],
    defaultModelId: "default",
    defaultEffort: null,
    error: null,
    models: [
      {
        id: "default",
        name: "CLI default",
        description: "Opus 5.5 · For complex work and everyday tasks",
        resolvedModel: "claude-opus-5-5",
        supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        id: "opus",
        name: "Opus 5.5",
        description: "For complex work and everyday tasks",
        resolvedModel: "claude-opus-5-5",
        supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        id: "sonnet",
        name: "Sonnet 5.5",
        description: "Most efficient for simpler tasks",
        resolvedModel: "claude-sonnet-5-5",
        supportedEfforts: ["low", "medium", "high"],
      },
      {
        id: "haiku",
        name: "Haiku 5.5",
        description: "Fastest for quick answers",
        resolvedModel: "claude-haiku-5-5",
      },
    ],
  },
  {
    provider: "antigravity",
    permissionModes: [{ id: "default", name: "Default" }],
    defaultModelId: "gemini-4-neon",
    defaultEffort: "high",
    error: null,
    models: [
      {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        supportedEfforts: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "gemini-4-carbon",
        name: "Gemini 4 Carbon",
        supportedEfforts: ["low", "medium", "high"],
      },
      { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
    ],
  },
  {
    provider: "grok",
    permissionModes: [{ id: "bypassPermissions", name: "Always-approve" }],
    defaultModelId: "grok-4.7",
    defaultEffort: null,
    error: null,
    models: [
      { id: "grok-4.7", name: "Grok 4.7" },
      { id: "composer-2.5", name: "Composer 2.5" },
    ],
  },
];

/** What a thread of Claude's has beside its state. */
export const claudeProps = {
  agentSettings: defaultSettings.agents.claude,
  providerCatalog: sampleProviderCatalog[0]!,
  mentionable: mentionableModels(defaultSettings.agents, sampleProviderCatalog),
};

/** Threads to forward a reply to, as the server finds them. */
export const forwardTargets: ReadonlyArray<FoundThread> = [
  {
    threadId: "t-feat",
    title: "サイドバーの長いブランチ名を省略表示にして",
    provider: "claude",
    repository: "hiramake",
    branch: "feat/sidebar-ellipsis",
    running: true,
    lastReply: { text: "`ThreadFooter` を確認しています。", at: at(2990) },
  },
  {
    threadId: "t-fix",
    title: "WebGL のコンテキストが失われたときのちらつきを直して",
    provider: "antigravity",
    repository: "hiramake",
    branch: "fix/terminal-resize-flicker-after-webgl-context-loss",
    running: false,
    lastReply: { text: "コンテキストを作り直すようにしました。", at: at(2280) },
  },
  {
    threadId: "t-long",
    title: "README を整理して",
    provider: "claude",
    repository: "an-unusually-long-repository-name-that-overflows-the-sidebar",
    branch: null,
    running: false,
    lastReply: { text: "整理しました。", at: "2026-12-11T09:00:00.000Z" },
  },
];

/** In a repository folder, unless `worktreeId` says otherwise. */
export const makeThread = (overrides: Partial<ThreadState> = {}): ThreadState => ({
  threadId: "t1",
  repositoryId: overrides.cwd ?? FIXTURE_CWD,
  worktreeId: null,
  title: null,
  provider: "claude",
  cwd: FIXTURE_CWD,
  model: "claude-sonnet-4-5",
  effort: null,
  permissionMode: "default",
  permissionModeSeq: 1,
  gitAction: null,
  providerSessionId: "ps-1",
  status: "idle",
  activeTurnId: null,
  turnStartedAt: null,
  queuedMessages: [],
  stopped: false,
  unread: false,
  failed: false,
  lastActiveAt: at(0),
  createdSeq: 1,
  pendingApprovals: [],
  delegatedBy: null,
  delegates: [],
  context: null,
  usageStop: null,
  project: null,
  ...overrides,
});

// --- Timeline items --------------------------------------------------------

export const userMessage = (text: string, overrides: Partial<UserMessageItem> = {}): UserMessageItem => ({
  _tag: "UserMessage",
  id: id("user"),
  turnId: "turn-1",
  text,
  attachments: [],
  at: at(3),
  ...overrides,
});

export const thinking = (text: string, overrides: Partial<ThinkingItem> = {}): ThinkingItem => ({
  _tag: "Thinking",
  id: id("thinking"),
  turnId: "turn-1",
  text,
  streaming: false,
  parentToolUseId: null,
  at: at(4),
  ...overrides,
});

export const assistantMessage = (
  text: string,
  overrides: Partial<AssistantMessageItem> = {},
): AssistantMessageItem => ({
  _tag: "AssistantMessage",
  id: id("assistant"),
  turnId: "turn-1",
  text,
  streaming: false,
  parentToolUseId: null,
  at: at(5),
  ...overrides,
});

/** A tool call; `input` is serialized to `inputJson` as the provider sends it. */
export const toolCall = (
  name: string,
  input: unknown,
  overrides: Partial<Omit<ToolCallItem, "inputJson">> = {},
): ToolCallItem => {
  const toolUseId = overrides.toolUseId ?? id("toolu");
  return {
    _tag: "ToolCall",
    id: id("tool"),
    turnId: "turn-1",
    toolUseId,
    name,
    inputJson: JSON.stringify(input),
    status: "completed",
    output: null,
    parentToolUseId: null,
    startedAt: at(6),
    at: at(6),
    ...overrides,
  };
};

/** What a turn changed, if these are all of its files. */
export const turnFiles = (list: ReadonlyArray<GitBranchFile>): TurnFiles => ({
  files: list.length,
  additions: list.reduce((sum, file) => sum + (file.additions ?? 0), 0),
  deletions: list.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
  list,
});

export const turnSummary = (overrides: Partial<TurnSummaryItem> = {}): TurnSummaryItem => ({
  _tag: "TurnSummary",
  id: id("summary"),
  turnId: "turn-1",
  status: "completed",
  error: null,
  costUsd: 0.0421,
  durationMs: 18_400,
  changes: null,
  at: at(30),
  ...overrides,
});

export const errorNotice = (message: string, overrides: Partial<ErrorNoticeItem> = {}): ErrorNoticeItem => ({
  _tag: "ErrorNotice",
  id: id("error"),
  message,
  at: at(31),
  ...overrides,
});

export const sessionRebuilt = (overrides: Partial<SessionRebuiltItem> = {}): SessionRebuiltItem => ({
  _tag: "SessionRebuilt",
  id: id("rebuilt"),
  at: at(4),
  ...overrides,
});

export const mcpServersUnavailable = (
  overrides: Partial<McpServersUnavailableItem> = {},
): McpServersUnavailableItem => ({
  _tag: "McpServersUnavailable",
  id: id("mcp"),
  servers: [
    { name: "linear", needsSignIn: true, error: null },
    { name: "sentry", needsSignIn: true, error: null },
    { name: "postgres", needsSignIn: false, error: "spawn uvx ENOENT" },
  ],
  at: at(1),
  ...overrides,
});

export const contextCompacted = (overrides: Partial<ContextCompactedItem> = {}): ContextCompactedItem => ({
  _tag: "ContextCompacted",
  id: id("compacted"),
  beforeTokens: 167_000,
  afterTokens: 24_000,
  at: at(5),
  ...overrides,
});

export const usageNote = (note: UsageNote): UsageNoteItem => ({
  _tag: "UsageNote",
  id: id("usage"),
  turnId: "turn-1",
  note,
  at: at(5),
});

export const approval = (
  toolName: string,
  input: unknown,
  overrides: Partial<Omit<PendingApproval, "inputJson">> = {},
): PendingApproval => ({
  requestId: overrides.requestId ?? id("req"),
  toolName,
  inputJson: JSON.stringify(input),
  reason: null,
  at: at(20),
  ...overrides,
});

// --- Ready-made conversations ---------------------------------------------

const TYPICAL_REQUEST = "サイドバーのリポジトリ名が長いと折り返してしまうので、省略表示にしてください。";

/** One finished turn that reads, edits and tests: the common shape of a thread. */
export const typicalTurn = (): ReadonlyArray<TimelineItem> => [
  userMessage(TYPICAL_REQUEST),
  thinking(
    "The sidebar repository label probably lacks `overflow: hidden` and `text-overflow: ellipsis`. Let me look at App.ts first.",
  ),
  toolCall(
    "Read",
    { file_path: `${FIXTURE_CWD}/apps/desktop/src/renderer/App.ts`, offset: 60, limit: 40 },
    {
      output: '    60\tconst styles = stylex.create({\n    61\t  shell: {\n    62\t    display: "flex",\n…',
    },
  ),
  toolCall(
    "Grep",
    { pattern: "repositoryLabel", path: `${FIXTURE_CWD}/apps/desktop/src` },
    {
      output:
        "apps/desktop/src/renderer/App.ts:212:  repositoryLabel: {\napps/desktop/src/renderer/App.ts:1180:      .attrs(stylex.attrs(styles.repositoryLabel))",
    },
  ),
  toolCall(
    "Edit",
    {
      file_path: `${FIXTURE_CWD}/apps/desktop/src/renderer/App.ts`,
      old_string: "  repositoryLabel: {\n    fontWeight: 600,\n  },",
      new_string:
        '  repositoryLabel: {\n    fontWeight: 600,\n    overflow: "hidden",\n    textOverflow: "ellipsis",\n    whiteSpace: "nowrap",\n  },',
    },
    { output: "The file has been updated." },
  ),
  toolCall(
    "Bash",
    { command: "bun test apps/desktop", description: "Run desktop tests" },
    {
      output: " 142 pass\n 0 fail\nRan 142 tests across 6 files. [2.31s]",
    },
  ),
  assistantMessage(
    "`repositoryLabel` に省略表示のスタイルを追加しました。\n\n- `overflow: hidden`\n- `text-overflow: ellipsis`\n- `white-space: nowrap`\n\nテストはすべて通っています。",
  ),
  turnSummary(),
];

/**
 * A turn that has the agent's subagents at work: two that run, one of them on its first step, one that is done, and one
 * that failed.
 */
export const subagentTurn = (): ReadonlyArray<TimelineItem> => {
  const start = (toolUseId: string, input: object, overrides: Partial<Omit<ToolCallItem, "inputJson">> = {}) =>
    toolCall("Agent", input, { id: toolUseId, toolUseId, status: "running", startedAt: at(6), ...overrides });
  const file = (rel: string) => `${FIXTURE_CWD}/${rel}`;
  const [draws, state, history] = [
    { parentToolUseId: "agent-draws" },
    { parentToolUseId: "agent-state" },
    { parentToolUseId: "agent-history" },
  ];
  return [
    userMessage("ツールバーのタブにブランチ名も出したい。どこを変えればいいか調べて。", { id: "subagents-ask" }),
    assistantMessage("画面、アプリとの受け渡し、過去の変更に分けて、並行して調べます。", { id: "subagents-plan" }),
    start("agent-draws", {
      description: "ブランチ名の描画箇所を調査",
      subagent_type: "Explore",
      prompt: "ブランチ名を画面に描いている箇所をすべて探し、どの状態から値を受け取っているかをまとめてください。",
    }),
    start("agent-state", {
      description: "タブの状態の受け渡しを調査",
      subagent_type: "general-purpose",
      prompt: "ページからツールバーのタブへ、どの状態が渡っているかを調べてください。",
    }),
    start(
      "agent-history",
      {
        description: "過去の似た変更を確認",
        subagent_type: "Explore",
        prompt: "タブの表示を変えた過去のコミットを探してください。",
      },
      { status: "completed", output: "4 か所を一緒に変えています。", at: at(54) },
    ),
    start(
      "agent-docs",
      { description: "外部の資料を確認", prompt: "関連する資料を探してください。" },
      { status: "error", output: "ネットワークに接続できませんでした。", at: at(12) },
    ),
    toolCall(
      "Grep",
      { pattern: "WorktreeBranch", path: file("apps/web/src") },
      { ...draws, output: "ThreadFooter.ts" },
    ),
    toolCall("Bash", { command: "git log --oneline -- WorktreeView.ts" }, { ...history, output: "2a6a87e" }),
    assistantMessage("描画は `ThreadFooter` の下段だけです。値の出どころを続けて確認します。", draws),
    assistantMessage("4 か所を一緒に変えています。", history),
    toolCall("Read", { file_path: file("apps/web/src/state/WorkspaceState.ts") }, { ...draws, status: "running" }),
    thinking("The tab bar's state is defined in the protocol.", { ...state, streaming: true }),
  ];
};

/** A thread whose agent handed work to other models: the threads that work for it, and the timelines of all. */
export const delegateTurn = (): {
  readonly threads: ReadonlyArray<ThreadState>;
  readonly timelines: Readonly<Record<string, ReadonlyArray<TimelineItem>>>;
} => {
  const [neon, opus] = [
    { provider: "antigravity", model: "gemini-4-neon" },
    { provider: "claude", model: "opus" },
  ] as const;
  const copy = { threadId: "d1", title: "UI の文体を確認して修正", ...neon };
  const docs = { threadId: "d2", title: "README の説明を見直し", ...opus };
  const done = { threadId: "d3", title: "設定画面の文言を確認", ...neon };
  const line = (delegate: Delegate, status: DelegateItem["status"], to = 90): DelegateItem => ({
    _tag: "Delegate",
    id: id("delegate"),
    delegate,
    status,
    startedAt: at(30),
    at: at(to),
  });
  const thread = ({ threadId, title, provider, model }: Delegate, running: boolean) =>
    makeThread({
      threadId,
      title,
      provider,
      model,
      delegatedBy: "t1",
      ...(running ? { status: "running", activeTurnId: "turn-d", turnStartedAt: at(30) } : {}),
    });
  return {
    threads: [thread(copy, true), thread(docs, true), thread(done, false)],
    timelines: {
      t1: [
        userMessage(
          "メンションの表示を実装して、完了したら UI の文体などは @model:antigravity/gemini-4-neon に確認と修正をしてもらって。README は @model:claude/opus に。",
        ),
        assistantMessage("実装が終わりました。設定画面の文言から確認を任せます。"),
        line(done, "completed"),
        {
          _tag: "DelegateReport",
          id: id("report"),
          turnId: "turn-1",
          report: { ...done, status: "completed" },
          at: at(90),
        },
        assistantMessage("設定画面は問題ありませんでした。残りの確認を任せました。"),
        line({ ...docs, threadId: "d4" }, "error"),
        line({ ...docs, threadId: "d5" }, "interrupted"),
        line(copy, "running"),
        line(docs, "running"),
      ],
      d1: [
        userMessage("UI の文言を確認し、必要なら直してください。", { fromThread: "t1", turnId: "turn-d" }),
        toolCall("Read", { file_path: `${FIXTURE_CWD}/apps/web/src/App.ts` }, { turnId: "turn-d", status: "running" }),
      ],
      d2: [userMessage("README を見直してください。", { fromThread: "t1", turnId: "turn-d" })],
    },
  };
};

// --- A whole workspace ------------------------------------------------------

const WORKTREE_ROOT = "/Users/me/.hiramake/worktrees";
export const FEAT_WORKTREE = `${WORKTREE_ROOT}/hiramake/k3j9x2`;
export const FIX_WORKTREE = `${WORKTREE_ROOT}/hiramake/p7m2q8`;
/** Not in `sampleWorkspace`: a worktree whose branch still has its folder's name. */
export const NEW_WORKTREE = `${WORKTREE_ROOT}/hiramake/brave-otter-x3k9q2`;
export const LONG_REPOSITORY = "/Users/me/src/an-unusually-long-repository-name-that-overflows-the-sidebar";

/**
 * Two repositories: `hiramake` with two worktrees (one running thread that waits on an
 * approval, one idle with a failed turn), and a repository with a long name.
 */
export const sampleWorkspace = (overrides: Partial<WorkspaceState> = {}): WorkspaceState =>
  makeWorkspace({
    lastSeq: 40,
    repositories: new Map([
      [FIXTURE_CWD, makeRepository(FIXTURE_CWD, { addedSeq: 1 })],
      [LONG_REPOSITORY, makeRepository(LONG_REPOSITORY, { addedSeq: 2, branch: "develop" })],
    ]),
    worktrees: new Map([
      [FEAT_WORKTREE, makeWorktree(FEAT_WORKTREE, FIXTURE_CWD, "feat/sidebar-ellipsis", { createdSeq: 3 })],
      [
        FIX_WORKTREE,
        makeWorktree(FIX_WORKTREE, FIXTURE_CWD, "fix/terminal-resize-flicker-after-webgl-context-loss", {
          createdSeq: 4,
        }),
      ],
    ]),
    threads: new Map([
      ["t-main", makeThread({ threadId: "t-main", cwd: FIXTURE_CWD, createdSeq: 5, title: TYPICAL_REQUEST })],
      [
        "t-feat",
        makeThread({
          threadId: "t-feat",
          repositoryId: FIXTURE_CWD,
          worktreeId: FEAT_WORKTREE,
          cwd: FEAT_WORKTREE,
          createdSeq: 6,
          status: "running",
          activeTurnId: "turn-1",
          title: "サイドバーの長いブランチ名を省略表示にして",
          pendingApprovals: [approval("Bash", { command: "bun test apps/desktop" }, { requestId: "req-feat" })],
        }),
      ],
      [
        "t-fix",
        makeThread({
          threadId: "t-fix",
          repositoryId: FIXTURE_CWD,
          worktreeId: FIX_WORKTREE,
          cwd: FIX_WORKTREE,
          createdSeq: 7,
          provider: "antigravity",
          model: "gemini-4-neon",
          effort: "high",
          title: "WebGL のコンテキストが失われたときのちらつきを直して",
          unread: true,
        }),
      ],
      [
        "t-long",
        makeThread({
          threadId: "t-long",
          cwd: LONG_REPOSITORY,
          createdSeq: 8,
          title: "README を整理して",
        }),
      ],
    ]),
    ...overrides,
  });

/** What was said and done in each thread of `sampleWorkspace`. */
export const sampleTimelines: Readonly<Record<string, ReadonlyArray<TimelineItem>>> = {
  "t-main": typicalTurn(),
  "t-feat": [
    userMessage("サイドバーの長いブランチ名を省略表示にして"),
    toolCall("Read", { file_path: `${FEAT_WORKTREE}/apps/desktop/src/renderer/App.ts` }, { output: "…" }),
  ],
  "t-fix": [
    userMessage("WebGL のコンテキストが失われたときのちらつきを直して"),
    turnSummary({ status: "error", error: "Provider process exited with code 1", costUsd: null }),
  ],
  "t-long": [userMessage("README を整理して"), assistantMessage("整理しました。"), turnSummary()],
};

/** A moment of `replayFrames`: the workspace, and the timeline of the thread that runs. */
export interface ReplayFrame {
  readonly workspace: WorkspaceState;
  readonly threadId: string;
  readonly items: ReadonlyArray<TimelineItem>;
}

/**
 * The frames of one turn in `FIXTURE_CWD`'s thread, as the event stream
 * builds it: the message, thinking, a running tool, an approval, the answer.
 */
export const replayFrames = (): ReadonlyArray<ReplayFrame> => {
  const base = sampleWorkspace();
  const threadId = "t-main";
  const history = sampleTimelines[threadId] ?? [];
  const user = userMessage("テストを実行して結果を教えて", { turnId: "turn-r" });
  const think = thinking("I'll run the desktop test suite.", { turnId: "turn-r" });
  const runningTool = toolCall(
    "Bash",
    { command: "bun test apps/desktop" },
    {
      turnId: "turn-r",
      toolUseId: "toolu-replay",
      status: "running",
    },
  );
  const doneTool = { ...runningTool, status: "completed" as const, output: " 142 pass\n 0 fail" };
  const ask = approval("Bash", { command: "bun test apps/desktop" }, { requestId: "req-replay" });
  const answer = "142 件すべて成功しました。失敗しているテストはありません。";
  const reply = (text: string, seconds: number, streaming: boolean) =>
    assistantMessage(text, { id: "assistant-replay", turnId: "turn-r", at: at(seconds), streaming });
  const frame = (status: "idle" | "running", items: ReadonlyArray<TimelineItem>, asking = false) => ({
    thread: makeThread({
      threadId,
      cwd: FIXTURE_CWD,
      createdSeq: 5,
      title: TYPICAL_REQUEST,
      status,
      activeTurnId: status === "running" ? "turn-r" : null,
      pendingApprovals: asking ? [ask] : [],
    }),
    items: [...history, ...items],
  });
  const frames = [
    frame("running", [user]),
    frame("running", [user, { ...think, streaming: true }]),
    frame("running", [user, think], true),
    frame("running", [user, think, runningTool]),
    frame("running", [user, think, doneTool]),
    frame("running", [user, think, doneTool, reply(answer.slice(0, 12), 10, true)]),
    frame("running", [user, think, doneTool, reply(answer, 11, true)]),
    frame("idle", [user, think, doneTool, reply(answer, 12, false), turnSummary({ turnId: "turn-r" })]),
  ];
  return frames.map(({ thread, items }, i) => ({
    workspace: { ...base, lastSeq: base.lastSeq + i + 1, threads: new Map([...base.threads, [threadId, thread]]) },
    threadId,
    items,
  }));
};
