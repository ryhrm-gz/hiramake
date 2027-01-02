import { Case } from "effect/ui/testing";
import { threadCommandsLayer } from "../../fixtures/commands";
import { assistantMessage, at, FIXTURE_CWD, thinking, toolCall } from "../../fixtures/workspace";
import { ActivityGroup, ActivityGroupMessage } from "./ActivityGroup";

const file = (rel: string) => `${FIXTURE_CWD}/${rel}`;
const opened = [ActivityGroupMessage.ToggledActivity({ open: true })];

/** Most of the tools the timeline draws specially, once each. */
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
    "edit_file",
    {
      Path: file("apps/desktop/src/renderer/App.ts"),
      Edits: [
        { Target: "gap: 8,", Replacement: "gap: 12," },
        { Target: "fontSize: 13,", Replacement: "fontSize: 14," },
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
  toolCall("NotebookEdit", { notebook_path: file("analysis.ipynb"), cell_id: "c3", new_source: "df.describe()" }),
  toolCall("mcp__linear__get_issue", { id: "HIRAMAKE-42" }, { output: '{"title":"Sidebar labels overflow"}' }),
];

const steps = [
  thinking("The label probably lacks `text-overflow: ellipsis`. Let me look at App.ts first.", { at: at(8) }),
  toolCall("Read", { file_path: file("src/App.ts") }, { output: "…", at: at(9) }),
  toolCall("Grep", { pattern: "repositoryLabel", path: file("src") }, { output: "src/App.ts:212", at: at(11) }),
  toolCall("Bash", { command: "bun test" }, { status: "error", output: "1 fail", at: at(64) }),
  toolCall(
    "Edit",
    {
      file_path: file("src/App.ts"),
      old_string: "fontWeight: 600,",
      new_string: 'fontWeight: 600,\noverflow: "hidden",',
    },
    { output: "The file has been updated.", at: at(70) },
  ),
];
const running = [...steps, toolCall("Bash", { command: "bun run typecheck" }, { status: "running", at: at(71) })];

/** What the agent says on its way: the oldest is out of view, and one is longer than a line. */
const withNotes = [
  assistantMessage("まず `App.ts` のラベルを確認します。", { at: at(7) }),
  ...steps.slice(0, 2),
  assistantMessage("省略表示のスタイルがありません。ほかに同じラベルを描いている所がないかを調べます。", {
    at: at(10),
  }),
  ...steps.slice(2, 3),
  assistantMessage(
    "ここだけでした。今のテストを先に動かして、スタイルを足す前から落ちているものがないかを確かめておきます。落ちていれば、それは分けて伝えます。",
    { at: at(12) },
  ),
  ...steps.slice(3),
  assistantMessage("スタイルを足したので、最後に型を確かめます。", { at: at(71) }),
];

const props = { startedAt: at(3), active: false, provider: "claude", cwd: FIXTURE_CWD, files: [] } as const;

export const ActivityGroupCases = Case.make(ActivityGroup, {
  closed: { props: { ...props, items: steps }, layer: threadCommandsLayer },
  open: { props: { ...props, items: steps }, messages: opened, layer: threadCommandsLayer },
  running: { props: { ...props, items: running, active: true }, layer: threadCommandsLayer },
  notes: {
    props: { ...props, items: [...withNotes, running.at(-1)!], active: true },
    layer: threadCommandsLayer,
  },
  notesOpen: { props: { ...props, items: withNotes }, messages: opened, layer: threadCommandsLayer },
  finishing: {
    props: { ...props, items: steps },
    messages: [ActivityGroupMessage.FinishedActivity({ step: "編集中 src/App.ts" })],
    layer: threadCommandsLayer,
  },
  runningOpen: { props: { ...props, items: running, active: true }, messages: opened, layer: threadCommandsLayer },
  thinking: {
    props: { ...props, items: [thinking("Hm", { streaming: true })], active: true },
    layer: threadCommandsLayer,
  },
  gallery: { props: { ...props, items: toolGallery }, messages: opened, layer: threadCommandsLayer },
});
