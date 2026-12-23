import { Case } from "effect/ui/testing";
import { threadCommandsLayer } from "../../fixtures/commands";
import { assistantMessage, at, FIXTURE_CWD, thinking, toolCall } from "../../fixtures/workspace";
import { ActivityGroup, ActivityGroupMessage } from "./ActivityGroup";

const file = (rel: string) => `${FIXTURE_CWD}/${rel}`;
const opened = [ActivityGroupMessage.ToggledActivity({ open: true })];

/** Every tool the timeline draws specially, once each. */
const toolGallery = [
  thinking("Let me try every tool once, starting with the README."),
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
];

const steps = [
  thinking("The label probably lacks `text-overflow: ellipsis`. Let me look at App.ts first.", { at: at(8) }),
  toolCall("Read", { file_path: file("src/App.ts") }, { output: "…", at: at(9) }),
  toolCall("Grep", { pattern: "projectLabel", path: file("src") }, { output: "src/App.ts:212", at: at(11) }),
  toolCall("Bash", { command: "bun test" }, { status: "error", output: "1 fail", at: at(64) }),
  toolCall(
    "Edit",
    { file_path: file("src/App.ts"), old_string: "fontWeight: 600,", new_string: 'fontWeight: 600,\noverflow: "hidden",' },
    { output: "The file has been updated.", at: at(70) },
  ),
];
const running = [...steps, toolCall("Bash", { command: "bun run typecheck" }, { status: "running", at: at(71) })];

const props = { startedAt: at(3), active: false, provider: "claude", cwd: FIXTURE_CWD } as const;

export const ActivityGroupCases = Case.make(ActivityGroup, {
  closed: { props: { ...props, items: steps }, layer: threadCommandsLayer },
  open: { props: { ...props, items: steps }, messages: opened, layer: threadCommandsLayer },
  running: { props: { ...props, items: running, active: true }, layer: threadCommandsLayer },
  runningOpen: { props: { ...props, items: running, active: true }, messages: opened, layer: threadCommandsLayer },
  thinking: {
    props: { ...props, items: [thinking("Hm", { streaming: true })], active: true },
    layer: threadCommandsLayer,
  },
  gallery: { props: { ...props, items: toolGallery }, messages: opened, layer: threadCommandsLayer },
});
