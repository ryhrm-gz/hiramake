import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Checkbox, RadioGroup, RadioGroupEvents } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { RespondToApproval } from "../../src/services/Commands";
import { COMMENTABLE } from "../../src/components/comment/lib/commentable";
import { ApprovalCardEvents, ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { nth, openedToolCall, toggled } from "./lib/scene";

test("TimelineItemView and ApprovalCard render rich Edit diffs and Bash commands", () => {
  const editItem = {
    _tag: "ToolCall",
    id: "seq-1",
    turnId: "turn-1",
    toolUseId: "tu-edit",
    name: "Edit",
    inputJson: JSON.stringify({
      file_path: "/Users/me/hiramake/src/app.ts",
      old_string: "const count = 1",
      new_string: "const count = 2\nconst ready = true",
      replace_all: true,
    }),
    status: "completed",
    output: "Updated /Users/me/hiramake/src/app.ts",
    parentToolUseId: "tu-agent",
    at: "2026-12-13T10:00:01.000Z",
  } as const;
  const bashItem = {
    _tag: "ToolCall",
    id: "seq-2",
    turnId: "turn-1",
    toolUseId: "tu-bash",
    name: "Bash",
    inputJson: JSON.stringify({
      command: "bun test",
      description: "Run desktop tests",
      dangerouslyDisableSandbox: true,
    }),
    status: "error",
    output: "1 test failed",
    parentToolUseId: null,
    at: "2026-12-13T10:00:02.000Z",
  } as const;
  const editApproval = {
    requestId: "req-edit",
    toolName: "Edit",
    inputJson: JSON.stringify({
      file_path: "/Users/me/hiramake/src/config.ts",
      old_string: "export const debug = false",
      new_string: "export const debug = true",
    }),
    reason: "Modify config",
    at: "2026-12-13T10:00:03.000Z",
  } as const;
  const bashApproval = {
    requestId: "req-bash",
    toolName: "Bash",
    inputJson: JSON.stringify({
      command: "rm -rf dist",
      description: "Clean build output",
      dangerouslyDisableSandbox: true,
    }),
    reason: null,
    at: "2026-12-13T10:00:04.000Z",
  } as const;

  Effect.gen(function* () {
    const editItemScene = yield* openedToolCall({
      item: editItem,
      provider: "claude",
      cwd: "/Users/me/hiramake",
    });
    editItemScene
      .expect(Locator.testId("tool-summary-preview"))
      .toHaveText("src/app.ts")
      .expect(Locator.testId("badge-subagent"))
      .toHaveText("subagent")
      .expect(Locator.testId("tool-edit-diff"))
      .toHaveAttribute("class", /\S/)
      .expect(Locator.text("src/app.ts"))
      .toExist()
      .expect(Locator.text("replace all"))
      .toExist()
      .expect(Locator.text("const ready = true"))
      .toExist()
      .expect(Locator.text("Raw JSON"))
      .toExist();

    const sourcesIn = (s: typeof editItemScene) =>
      s.all(Locator.attr(COMMENTABLE)).map(({ attrs }) => attrs?.[COMMENTABLE]);
    expect(sourcesIn(editItemScene)).toEqual(["src/app.ts", "src/app.ts"]);

    const bashItemScene = yield* openedToolCall({
      item: bashItem,
      provider: "claude",
      cwd: "/Users/me/hiramake",
    });
    bashItemScene
      .expect(Locator.testId("tool-summary-preview"))
      .toHaveText("$ bun test")
      .expect(Locator.testId("tool-bash-command"))
      .toHaveAttribute("class", /\S/)
      .expect(Locator.text("Run desktop tests"))
      .toExist()
      .expect(Locator.text("no sandbox"))
      .toExist()
      .expect(Locator.text("Raw JSON"))
      .toExist();

    // The command goes without saying where it is from
    expect(sourcesIn(bashItemScene)).toEqual(["", "$ bun test"]);

    const editApprovalScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/Users/me/hiramake",
      approval: editApproval,
      connected: true,
    });
    editApprovalScene
      .expect(Locator.testId("tool-edit-diff"))
      .toExist()
      .expect(Locator.text("src/config.ts"))
      .toExist()
      .expect(Locator.text("export const debug = true"))
      .toExist()
      .expect(Locator.text("Raw JSON"))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "許可" }))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "拒否" }))
      .toExist()
      .expect(HtmlLocator.label("Edit の拒否理由"))
      .toExist();

    const bashApprovalScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/Users/me/hiramake",
      approval: bashApproval,
      connected: true,
    });
    bashApprovalScene
      .expect(Locator.testId("tool-bash-command"))
      .toExist()
      .expect(Locator.text("Clean build output"))
      .toExist()
      .expect(Locator.text("rm -rf dist"))
      .toExist()
      .expect(Locator.text("no sandbox"))
      .toExist()
      .expect(Locator.text("Raw JSON"))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "許可" }))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "拒否" }))
      .toExist()
      .expect(HtmlLocator.label("Bash の拒否理由"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Antigravity, search, and todo tools richly and falls back to raw JSON safely", () => {
  const items = [
    {
      _tag: "ToolCall",
      id: "seq-1",
      turnId: "turn-1",
      toolUseId: "tu-agy-run",
      name: "run_command",
      inputJson: JSON.stringify({ CommandLine: "git status", toolSummary: "Check git status" }),
      status: "completed",
      output: "clean",
      parentToolUseId: null,
      at: "2026-12-13T10:00:01.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-2",
      turnId: "turn-1",
      toolUseId: "tu-agy-edit",
      name: "edit_file",
      inputJson: JSON.stringify({
        Path: "/Users/me/hiramake/a.ts",
        Edits: [
          { Target: "one", Replacement: "two" },
          { Target: "three", Replacement: "four" },
        ],
      }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:02.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-3",
      turnId: "turn-1",
      toolUseId: "tu-agy-write",
      name: "write_file",
      inputJson: JSON.stringify({
        Path: "/Users/me/hiramake/new.ts",
        Content: "export const n = 1",
        Overwrite: true,
      }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:03.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-4",
      turnId: "turn-1",
      toolUseId: "tu-agy-read",
      name: "read_file",
      inputJson: JSON.stringify({ Path: "/Users/me/hiramake/b.ts", StartLine: 10, EndLine: 20 }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:04.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-5",
      turnId: "turn-1",
      toolUseId: "tu-grep",
      name: "Grep",
      inputJson: JSON.stringify({ pattern: "ThreadPanel", path: "/Users/me/hiramake/apps", glob: "*.ts" }),
      status: "completed",
      output: "matches",
      parentToolUseId: null,
      at: "2026-12-13T10:00:05.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-6",
      turnId: "turn-1",
      toolUseId: "tu-glob",
      name: "Glob",
      inputJson: JSON.stringify({ pattern: "**/*.test.ts", path: "/Users/me/hiramake/apps" }),
      status: "completed",
      output: "files",
      parentToolUseId: null,
      at: "2026-12-13T10:00:06.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-7",
      turnId: "turn-1",
      toolUseId: "tu-todo",
      name: "TodoWrite",
      inputJson: JSON.stringify({
        todos: [
          { content: "Implement parser", status: "completed", activeForm: "Implementing parser" },
          { content: "Run build", status: "in_progress", activeForm: "Running build" },
        ],
      }),
      status: "completed",
      output: "ok",
      parentToolUseId: null,
      at: "2026-12-13T10:00:07.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-8",
      turnId: "turn-1",
      toolUseId: "tu-mcp",
      name: "mcp__custom__ping",
      inputJson: '{"command":"not-a-bash-card"}',
      status: "completed",
      output: "pong",
      parentToolUseId: null,
      at: "2026-12-13T10:00:08.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-9",
      turnId: "turn-1",
      toolUseId: "tu-invalid",
      name: "Edit",
      inputJson: "{broken-json",
      status: "error",
      output: "parse error",
      parentToolUseId: null,
      at: "2026-12-13T10:00:09.000Z",
    },
  ] as const;

  Effect.gen(function* () {
    const runCmd = yield* openedToolCall({ item: items[0], provider: "claude", cwd: "/Users/me/hiramake" });
    runCmd.expect(Locator.testId("tool-bash-command")).toExist().expect(Locator.text("Check git status")).toExist();

    const editMulti = yield* openedToolCall({ item: items[1], provider: "claude", cwd: "/Users/me/hiramake" });
    editMulti
      .expect(Locator.testId("tool-edit-diff"))
      .toExist()
      .expect(Locator.text("編集 1 / 2"))
      .toExist()
      .expect(Locator.text("編集 2 / 2"))
      .toExist();

    const writePreview = yield* openedToolCall({ item: items[2], provider: "claude", cwd: "/Users/me/hiramake" });
    writePreview
      .expect(Locator.testId("tool-write-preview"))
      .toExist()
      .expect(Locator.text("overwrite"))
      .toExist()
      .expect(Locator.text("export const n = 1"))
      .toExist();

    const readRef = yield* openedToolCall({ item: items[3], provider: "claude", cwd: "/Users/me/hiramake" });
    readRef.expect(Locator.testId("tool-read-ref")).toExist().expect(Locator.text("L10-20")).toExist();

    const grepCard = yield* openedToolCall({ item: items[4], provider: "claude", cwd: "/Users/me/hiramake" });
    grepCard.expect(Locator.testId("tool-grep")).toExist().expect(Locator.text("glob: *.ts")).toExist();

    const globCard = yield* openedToolCall({ item: items[5], provider: "claude", cwd: "/Users/me/hiramake" });
    globCard.expect(Locator.testId("tool-glob")).toExist().expect(Locator.text("**/*.test.ts")).toExist();

    const todoCard = yield* openedToolCall({ item: items[6], provider: "claude", cwd: "/Users/me/hiramake" });
    todoCard
      .expect(Locator.testId("tool-todo-list"))
      .toExist()
      .expect(Locator.text("Implement parser"))
      .toExist()
      .expect(Locator.text("Run build"))
      .toExist();

    const mcpCard = yield* openedToolCall({ item: items[7], provider: "claude", cwd: "/Users/me/hiramake" });
    mcpCard.expect(Locator.text('{"command":"not-a-bash-card"}')).toExist();

    const invalidCard = yield* openedToolCall({ item: items[8], provider: "claude", cwd: "/Users/me/hiramake" });
    invalidCard.expect(Locator.text("{broken-json")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView and ApprovalCard render AskUserQuestion read-only and interactive cards", () => {
  const questionInput = {
    questions: [
      {
        question: "Which state store?",
        header: "State",
        options: [
          { label: "Option A", description: "Lightweight store", preview: "const store = create()" },
          { label: "Option B", description: "Full ORM" },
        ],
        multiSelect: false,
      },
      {
        question: "Which features?",
        header: "Features",
        options: [
          { label: "Feat 1", description: "Fast diff" },
          { label: "Feat 2", description: "Dark mode" },
          { label: "Feat 3", description: "Shortcuts" },
        ],
        multiSelect: true,
      },
    ],
  };

  const timelineItem = {
    _tag: "ToolCall",
    id: "seq-q-done",
    turnId: "turn-1",
    toolUseId: "tu-q-done",
    name: "AskUserQuestion",
    inputJson: JSON.stringify({
      ...questionInput,
      answers: { "Which state store?": "Option A", "Which features?": "Feat 1, Feat 2" },
    }),
    status: "completed",
    output: "Answered",
    parentToolUseId: null,
    at: "2026-12-13T10:00:00.000Z",
  } as const;

  const pendingApproval = {
    requestId: "req-q-1",
    toolName: "AskUserQuestion",
    inputJson: JSON.stringify(questionInput),
    reason: null,
    at: "2026-12-13T10:00:01.000Z",
  } as const;

  Effect.gen(function* () {
    const timelineItemScene = yield* openedToolCall({
      item: timelineItem,
      provider: "claude",
      cwd: "/repo",
    });
    timelineItemScene
      .expect(Locator.testId("tool-ask-question"))
      .toExist()
      .expect(Locator.text("✓ Option A"))
      .toExist()
      .expect(Locator.text("✓ Feat 1"))
      .toExist()
      .expect(Locator.text("✓ Feat 2"))
      .toExist();

    const pendingCard = HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: pendingApproval,
      connected: true,
    });
    const s = yield* pendingCard;

    const card = Locator.testId("approval-question-card");
    const submitBtn = HtmlLocator.role("button", { name: "回答を送信" });
    s.expect(card)
      .toExist()
      .expect(Locator.text("質問 (2)"))
      .toExist()
      .expect(Locator.text("const store = create()"))
      .toExist()
      .expect(submitBtn)
      .toBeDisabled();

    const storeGroup = "q-req-q-1-0";
    const feat = (index: number) => `q-req-q-1-1:${index}`;
    s.expect(HtmlLocator.role("radiogroup", { name: "Which state store?" }))
      .toExist()
      .expect(HtmlLocator.role("radio", { name: "Option A" }).pipe(Locator.inside(card)))
      .toBeChecked(false)
      .childEmit(RadioGroup, storeGroup, RadioGroupEvents.Picked({ value: "Option A" }))
      .expect(HtmlLocator.role("radio", { name: "Option A" }).pipe(Locator.inside(card)))
      .toBeChecked()
      .expect(submitBtn)
      .toBeDisabled()
      .childEmit(Checkbox, feat(1), toggled(true))
      .childEmit(Checkbox, feat(0), toggled(true))
      .expect(HtmlLocator.role("checkbox", { name: "Feat 1" }).pipe(Locator.inside(card)))
      .toBeChecked()
      .expect(submitBtn)
      .toBeDisabled(false)
      .click(submitBtn)
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());

    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "allow",
      message: null,
      answers: {
        "Which state store?": "Option A",
        "Which features?": "Feat 1, Feat 2",
      },
    });
    s.resolve(RespondToApproval, { requestId: "req-q-1" });

    // Typing into "Other" auto-selects it and submits the custom text; Decline sends deny with note
    const customInput = HtmlLocator.label("「Which state store?」のその他の回答");
    const other = yield* pendingCard;
    other
      .type(customInput, "Custom SQLite")
      .expect(nth(HtmlLocator.role("radio", { name: "その他" }).pipe(Locator.inside(card)), 0))
      .toBeChecked()
      .childEmit(Checkbox, feat(0), toggled(true))
      .childEmit(Checkbox, feat(1), toggled(true))
      .childEmit(Checkbox, feat(0), toggled(false))
      .click(submitBtn)
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(other.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "allow",
      message: null,
      answers: {
        "Which state store?": "Custom SQLite",
        "Which features?": "Feat 2",
      },
    });
    other.resolve(RespondToApproval, { requestId: "req-q-1" });

    const declined = yield* pendingCard;
    declined
      .type(HtmlLocator.label("AskUserQuestion の拒否理由"), "Skip questions")
      .click(HtmlLocator.role("button", { name: "辞退" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(declined.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "deny",
      message: "Skip questions",
    });
    declined.resolve(RespondToApproval, { requestId: "req-q-1" });
  }).pipe(Effect.scoped, Effect.runSync);
});

/** The opened call of a tool with `input`, as Claude names and sends it. */
const openedInput = (name: string, input: unknown) =>
  openedToolCall({
    item: {
      _tag: "ToolCall",
      id: "seq-1",
      turnId: "turn-1",
      toolUseId: "tu-1",
      name,
      inputJson: JSON.stringify(input),
      status: "completed",
      output: "",
      parentToolUseId: null,
      at: "2026-12-13T10:00:01.000Z",
    },
    provider: "claude",
    cwd: "/repo",
  });

test("a Bash call shows how it was run", () => {
  Effect.gen(function* () {
    const s = yield* openedInput("Bash", {
      command: "bun run dev",
      run_in_background: true,
      timeout: 1500,
      cwd: "/repo/apps/server",
      allowed_domains: ["effect.website", "bun.sh"],
    });
    for (const pill of ["background", "timeout 1.5s", "cwd: apps/server", "domains: effect.website, bun.sh"]) {
      s.expect(Locator.text(pill)).toExist();
    }
    s.expect(Locator.text("no sandbox")).toBeAbsent();
    for (const [timeout, label] of [
      [120_000, "timeout 120s"],
      [500, "timeout 500ms"],
    ] as const) {
      const other = yield* openedInput("Bash", { command: "ls", timeout });
      other.expect(Locator.text(label)).toExist();
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("an Edit call numbers its edits, and says which replace all and which change nothing", () => {
  Effect.gen(function* () {
    const s = yield* openedInput("MultiEdit", {
      file_path: "/repo/src/a.ts",
      edits: [
        { old_string: "a", new_string: "b", replace_all: true },
        { old_string: "same", new_string: "same" },
      ],
    });
    s.expect(Locator.text("2 件の編集"))
      .toExist()
      .expect(Locator.text("編集 1 / 2"))
      .toExist()
      .expect(Locator.text("編集 2 / 2"))
      .toExist()
      .expect(Locator.text("replace all"))
      .toHaveCount(1)
      .expect(Locator.text("+1"))
      .toExist()
      .expect(Locator.text("-1"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a patch is drawn as a diff, and as it is when it has no hunks", () => {
  Effect.gen(function* () {
    const patch = ["@@ -1,2 +1,2 @@", " keep", "-old line", "+new line", "\\ No newline at end of file"].join("\n");
    const s = yield* openedInput("apply_patch", { path: "/repo/src/a.ts", patch });
    s.expect(Locator.testId("tool-patch-diff"))
      .toHaveText(/src\/a\.ts/)
      .expect(Locator.text("@@ -1,2 +1,2 @@"))
      .toExist()
      .expect(Locator.text("old line"))
      .toExist()
      .expect(Locator.text("new line"))
      .toExist()
      // Its backslash is part of the text
      .expect(Locator.text("\\", { exact: true }))
      .toBeAbsent();

    const raw = yield* openedInput("apply_patch", { patch: "*** Begin Patch" });
    raw.expect(Locator.testId("tool-patch-diff")).toHaveText("*** Begin Patch");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a Write call shows the start of a long file and how much is left out", () => {
  Effect.gen(function* () {
    const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");
    const short = yield* openedInput("Write", { file_path: "/repo/a.txt", content: `${lines(400)}\n` });
    short
      .expect(Locator.text("400 行"))
      .toExist()
      .expect(Locator.testId("tool-write-preview"))
      .toHaveText(/line 400\n?$/);

    const long = yield* openedInput("Write", { file_path: "/repo/a.txt", content: lines(403) });
    long
      .expect(Locator.text("403 行"))
      .toExist()
      .expect(Locator.text("… 他 3 行"))
      .toExist()
      .expect(Locator.testId("tool-write-preview"))
      .toHaveText(/line 400… 他 3 行$/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("calls that read and search show what they look for, and where", () => {
  Effect.gen(function* () {
    const cases: ReadonlyArray<readonly [string, unknown, string, ReadonlyArray<string>]> = [
      ["Read", { file_path: "/repo/a.ts", offset: 10, limit: 20 }, "tool-read-ref", ["a.ts", "offset 10", "limit 20"]],
      ["Read", { file_path: "/repo/a.pdf", pages: "1-5" }, "tool-read-ref", ["a.pdf", "pages 1-5"]],
      ["view_file", { AbsolutePath: "/repo/a.ts", StartLine: 5 }, "tool-read-ref", ["a.ts", "L5+"]],
      ["view_file", { AbsolutePath: "/repo/a.ts", EndLine: 9 }, "tool-read-ref", ["a.ts", "L1-9"]],
      [
        "Grep",
        {
          pattern: "TODO",
          path: "/repo/src",
          glob: "*.ts",
          type: "ts",
          "-i": true,
          multiline: true,
          output_mode: "count",
        },
        "tool-grep",
        ["TODO", "in src", "glob: *.ts", "type: ts", "ignore case", "multiline", "count"],
      ],
      ["Glob", { pattern: "**/*.ts", path: "/repo/src" }, "tool-glob", ["**/*.ts", "in src"]],
      [
        "WebFetch",
        { url: "https://effect.website", prompt: "Summarize" },
        "tool-webfetch",
        ["https://effect.website", "Summarize"],
      ],
      [
        "WebSearch",
        { query: "effect ui", allowed_domains: ["effect.website"], blocked_domains: ["example.com"] },
        "tool-websearch",
        ["effect ui", "allow: effect.website", "block: example.com"],
      ],
    ];
    for (const [name, input, testId, shown] of cases) {
      const s = yield* openedInput(name, input);
      const view = Locator.testId(testId);
      s.expect(view).toExist();
      for (const text of shown) s.expect(Locator.text(text).pipe(Locator.inside(view))).toExist();
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("subagent and notebook calls show their options and what they are given", () => {
  Effect.gen(function* () {
    const agent = yield* openedInput("Agent", {
      description: "Find the bug",
      prompt: "Look in src",
      subagent_type: "Explore",
      name: "scout",
      model: "haiku",
      isolation: "worktree",
      run_in_background: true,
    });
    for (const text of ["Explore", "scout", "haiku", "worktree", "background", "Find the bug", "Look in src"]) {
      agent.expect(Locator.text(text).pipe(Locator.inside(Locator.testId("tool-agent")))).toExist();
    }

    const notebook = yield* openedInput("NotebookEdit", {
      notebook_path: "/repo/a.ipynb",
      edit_mode: "insert",
      cell_type: "code",
      cell_id: "c1",
      new_source: "print(1)",
    });
    for (const text of ["a.ipynb", "insert", "code", "#c1", "print(1)"]) {
      notebook.expect(Locator.text(text).pipe(Locator.inside(Locator.testId("tool-notebook-edit")))).toExist();
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a todo list marks how far each item is", () => {
  Effect.gen(function* () {
    const statuses = [
      ["completed", "✓"],
      ["in_progress", "●"],
      ["failed", "✕"],
      ["skipped", "–"],
      ["pending", "○"],
    ] as const;
    const s = yield* openedInput("TodoWrite", {
      todos: statuses.map(([status]) => ({ content: `Item ${status}`, status })),
    });
    const rows = s.all(HtmlLocator.role("listitem").pipe(Locator.inside(Locator.testId("tool-todo-list"))));
    expect(rows).toHaveLength(statuses.length);
    for (const [index, [status, symbol]] of statuses.entries()) {
      s.expect(
        nth(HtmlLocator.role("listitem").pipe(Locator.inside(Locator.testId("tool-todo-list"))), index),
      ).toHaveText(`${symbol}Item ${status}`);
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("an answered question shows an answer of the user's own, beside the options picked", () => {
  Effect.gen(function* () {
    const answered = (multiSelect: boolean, answer: string) =>
      openedInput("AskUserQuestion", {
        questions: [{ question: "Which store?", options: [{ label: "A" }, { label: "B" }], multiSelect }],
        answers: { "Which store?": answer },
      });
    const card = Locator.testId("tool-ask-question");
    const single = yield* answered(false, "SQLite, or none");
    single.expect(card).toHaveText("Which store?○ A○ B✓ SQLite, or none");
    const both = yield* answered(true, "A, SQLite, or none");
    both.expect(card).toHaveText("Which store?複数選択可✓ A○ B✓ SQLite, or none");
    const options = yield* answered(true, "A, B");
    options.expect(card).toHaveText("Which store?複数選択可✓ A✓ B");
  }).pipe(Effect.scoped, Effect.runSync);
});
