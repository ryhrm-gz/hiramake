import { defaultSettings } from "@hiramake/protocol";
import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { sampleImage, sampleLog } from "../../fixtures/attachments";
import { threadCommandsFailingLayer, threadCommandsLayer, threadCommandsPendingLayer } from "../../fixtures/commands";
import { gitLayer, makeGitStatus } from "../../fixtures/git";
import { liveThreadsLayer, liveThreadsLoadingLayer } from "../../fixtures/live";
import { sampleOutputPreview } from "../../fixtures/toolOutputs";
import {
  approval,
  assistantMessage,
  errorNotice,
  FIXTURE_CWD,
  makeThread,
  sampleProviderCatalog,
  sessionRebuilt,
  thinking,
  toolCall,
  turnSummary,
  typicalTurn,
  userMessage,
} from "../../fixtures/workspace";
import type { TimelineItem } from "../../state/Timeline";
import { ApprovalCardMessage, ApprovalCardNoDeps } from "./ApprovalCard";
import { ThreadComposerMessage, ThreadComposerNoDeps } from "./Composer";
import { ThreadPanelNoDeps } from "./ThreadPanel";

const file = (rel: string) => `${FIXTURE_CWD}/${rel}`;
const claudeCatalog = sampleProviderCatalog.find((e) => e.provider === "claude") ?? null;
const antigravityCatalog = sampleProviderCatalog.find((e) => e.provider === "antigravity") ?? null;
const claudeProps = { agentSettings: defaultSettings.agents.claude, providerCatalog: claudeCatalog };
const antigravityProps = {
  agentSettings: defaultSettings.agents.antigravity,
  providerCatalog: antigravityCatalog,
};

const longMarkdown = [
  "## 変更内容のまとめ",
  "",
  "サイドバーの描画を見直し、長いプロジェクト名・ブランチ名・スレッドタイトルがすべて省略表示されるようにしました。",
  "",
  "### 主な変更",
  "",
  "1. `projectLabel` と `worktreeLabel` に `text-overflow: ellipsis` を追加",
  "2. ホバー時に `title` 属性でフルパスを表示",
  "3. 未承認の数を示すバッジが押し出されないよう `flexShrink: 0` を指定",
  "",
  "```ts",
  "projectLabel: {",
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

/** Every tool the timeline draws specially, once each. */
const toolGallery = [
  userMessage("いろいろなツールを使ってみて"),
  toolCall("Read", { file_path: file("README.md") }, { output: "# hiramake\n\nAgentic dev environment." }),
  toolCall(
    "Write",
    { file_path: file("docs/notes.md"), content: "# Notes\n\n- one\n- two\n" },
    {
      output: "File created successfully",
    },
  ),
  toolCall(
    "MultiEdit",
    {
      file_path: file("apps/desktop/src/renderer/App.ts"),
      edits: [
        { old_string: "gap: 8,", new_string: "gap: 12," },
        { old_string: "fontSize: 13,", new_string: "fontSize: 14," },
      ],
    },
    { output: "Applied 2 edits" },
  ),
  toolCall(
    "Bash",
    { command: "bun run typecheck", description: "Type-check all packages" },
    {
      status: "error",
      output:
        "apps/desktop/src/renderer/App.ts(212,5): error TS2322: Type 'number' is not assignable to type 'string'.",
    },
  ),
  toolCall(
    "Grep",
    { pattern: "TODO", path: FIXTURE_CWD, output_mode: "files_with_matches" },
    {
      output: "apps/server/src/index.ts\napps/desktop/src/renderer/App.ts",
    },
  ),
  toolCall("Glob", { pattern: "**/*.cases.ts" }, { output: "apps/desktop/src/renderer/ThreadPanel.cases.ts" }),
  toolCall(
    "WebFetch",
    { url: "https://stylexjs.com/docs/learn/", prompt: "How do I define variables?" },
    {
      output: "Use stylex.defineVars in a .stylex.ts file…",
    },
  ),
  toolCall(
    "WebSearch",
    { query: "xterm webgl addon resize flicker" },
    { output: "1. github.com/xtermjs/xterm.js/issues/…" },
  ),
  toolCall("TodoWrite", {
    todos: [
      { content: "Read the sidebar styles", status: "completed" },
      { content: "Add ellipsis to labels", status: "in_progress" },
      { content: "Run the tests", status: "pending" },
    ],
  }),
  toolCall(
    "Task",
    {
      description: "Find every place that renders a branch name",
      subagent_type: "Explore",
      prompt: "Search apps/desktop for branch labels.",
    },
    { toolUseId: "toolu-task", output: "Found 3 places: App.ts, WorktreeGitBadge.ts, GitDiffPanel.ts" },
  ),
  assistantMessage("ブランチ名を描画している箇所を探します。", { parentToolUseId: "toolu-task" }),
  toolCall(
    "Grep",
    { pattern: "branch", path: file("apps/desktop/src") },
    {
      parentToolUseId: "toolu-task",
      output: "App.ts\nWorktreeGitBadge.ts\nGitDiffPanel.ts",
    },
  ),
  toolCall("NotebookEdit", { notebook_path: file("analysis.ipynb"), cell_id: "c3", new_source: "df.describe()" }),
  toolCall("mcp__linear__get_issue", { id: "HIRAMAKE-42" }, { output: '{"title":"Sidebar labels overflow"}' }),
  turnSummary(),
];

const git = gitLayer({ status: makeGitStatus(FIXTURE_CWD) });

/** A timeline with `items`, the thread's Commands and its folder's git status. */
const withItems = (items: ReadonlyArray<TimelineItem>, commands: typeof threadCommandsLayer = threadCommandsLayer) =>
  Layer.mergeAll(
    commands,
    liveThreadsLayer(() => items),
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
  streaming: {
    props: {
      thread: makeThread({ status: "running", activeTurnId: "turn-1" }),
      connected: true,
      ...claudeProps,
    },
    layer: withItems([
      userMessage("テストが落ちている原因を調べて"),
      thinking("Let me run the failing test first to see the error message.", { streaming: false }),
      toolCall("Bash", { command: "bun test apps/desktop/test/ui/timeline.test.ts" }, { status: "running" }),
      assistantMessage("テストを実行して失敗の内容を確認しています。原因は", { streaming: true }),
    ]),
  },
  toolGallery: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems(toolGallery),
  },
  longContent: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([
      userMessage(
        "とても長いメッセージ。".repeat(40) + "\n\n改行も含みます。\nそして非常に長い単語: " + "a".repeat(200),
      ),
      toolCall("Bash", { command: "git log --oneline -n 2000" }, sampleOutputPreview),
      assistantMessage(longMarkdown),
      turnSummary({ costUsd: 1.2345, durationMs: 312_000 }),
    ]),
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
      turnSummary({ status: "interrupted", durationMs: 4_200 }),
    ]),
  },
  sessionRebuilt: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    layer: withItems([...typicalTurn(), userMessage("続きをお願い"), sessionRebuilt(), assistantMessage("続けます。")]),
  },
  sendFailed: {
    props: { thread: makeThread(), connected: true, ...claudeProps },
    model: { error: "このスレッドではすでにターンが実行中です" },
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
      agentSettings: {
        permissionMode: "default",
        defaultModel: null,
        defaultEffort: null,
        visibleModels: ["sonnet", "haiku"],
      },
      providerCatalog: claudeCatalog,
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

export const ThreadComposerCases = Case.make(ThreadComposerNoDeps, {
  sending: {
    props: {
      threadId: "t1",
      cwd: FIXTURE_CWD,
      provider: "claude",
      status: "idle",
      model: null,
      effort: null,
      connected: true,
      ...claudeProps,
    },
    messages: [
      ThreadComposerMessage.UpdatedDraft({ value: "次はダークテーマも対応して" }),
      ThreadComposerMessage.SubmittedTurn(),
    ],
    layer: threadCommandsPendingLayer,
  },
});

export const ApprovalCardCases = Case.make(ApprovalCardNoDeps, {
  resolving: {
    props: {
      threadId: "t1",
      cwd: FIXTURE_CWD,
      approval: approval("Bash", { command: "bun update" }, { requestId: "req-resolving" }),
      connected: true,
    },
    messages: [ApprovalCardMessage.ClickedApproval({ decision: "allow" })],
    layer: threadCommandsPendingLayer,
  },
});
