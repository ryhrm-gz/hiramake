import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { Checkbox, RadioGroup, RadioGroupEvents } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { RespondToApproval } from "../../src/services/Commands";
import type { ToolCallItem } from "../../src/state/Timeline";
import { COMMENTABLE } from "../../src/components/comment/lib/commentable";
import { ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ApprovalCardEvents } from "../../src/components/thread/lib/ApprovalCardModel";
import { approval, toolCall } from "../../src/fixtures/workspace";
import { nth, openedToolCall, toggled } from "./lib/scene";

test("TimelineItemView and ApprovalCard render rich Edit diffs and Bash commands", () => {
  const editItem = toolCall(
    "Edit",
    {
      file_path: "/Users/me/hiramake/src/app.ts",
      old_string: "const count = 1",
      new_string: "const count = 2\nconst ready = true",
      replace_all: true,
    },
    { output: "Updated /Users/me/hiramake/src/app.ts" },
  );
  const bashItem = toolCall(
    "Bash",
    { command: "bun test", description: "Run desktop tests", dangerouslyDisableSandbox: true },
    { status: "error", output: "1 test failed" },
  );
  const editApproval = approval("Edit", {
    file_path: "/Users/me/hiramake/src/config.ts",
    old_string: "export const debug = false",
    new_string: "export const debug = true",
  });

  Effect.gen(function* () {
    const editItemScene = yield* openedToolCall({
      item: editItem,
      provider: "claude",
      cwd: "/Users/me/hiramake",
    });
    editItemScene
      .expect(Locator.testId("tool-summary-preview"))
      .toHaveText("src/app.ts")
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
      .expect(HtmlLocator.role("button", { name: "Raw JSON" }))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Antigravity's tools richly and falls back to raw JSON safely", () => {
  const opened = (item: ToolCallItem) => openedToolCall({ item, provider: "claude", cwd: "/Users/me/hiramake" });
  Effect.gen(function* () {
    const runCmd = yield* opened(
      toolCall("run_command", { CommandLine: "git status", toolSummary: "Check git status" }),
    );
    runCmd.expect(Locator.testId("tool-bash-command")).toExist().expect(Locator.text("Check git status")).toExist();

    const writePreview = yield* opened(
      toolCall("write_file", {
        Path: "/Users/me/hiramake/new.ts",
        Content: "export const n = 1",
        Overwrite: true,
      }),
    );
    writePreview
      .expect(Locator.testId("tool-write-preview"))
      .toExist()
      .expect(Locator.text("overwrite"))
      .toExist()
      .expect(Locator.text("export const n = 1"))
      .toExist();

    const mcpCard = yield* opened(toolCall("mcp__custom__ping", { command: "not-a-bash-card" }));
    mcpCard.expect(Locator.text('{"command":"not-a-bash-card"}')).toExist();

    const invalidCard = yield* opened({ ...toolCall("Edit", {}), inputJson: "{broken-json" });
    invalidCard.expect(Locator.text("{broken-json")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard asks the questions of AskUserQuestion, and sends the answers", () => {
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

  const pendingApproval = approval("AskUserQuestion", questionInput, { requestId: "req-q-1" });

  Effect.gen(function* () {
    const pendingCard = HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: pendingApproval,
      connected: true,
    });
    const s = yield* pendingCard;

    const card = Locator.testId("approval-question-card");
    const submitBtn = HtmlLocator.role("button", { name: "Submit Answer" });
    s.expect(card)
      .toExist()
      .expect(Locator.text("const store = create()"))
      .toExist()
      .expect(submitBtn)
      .toBeDisabled();

    const storeGroup = "q-req-q-1-0";
    const feat = (index: number) => `q-req-q-1-1:${index}`;
    s.expect(HtmlLocator.role("radiogroup", { name: "Which state store?" }))
      .toExist()
      .expect(HtmlLocator.role("radio", { name: /^Option A/ }).pipe(Locator.inside(card)))
      .toBeChecked(false)
      .childEmit(RadioGroup, storeGroup, RadioGroupEvents.Picked({ value: "Option A" }))
      .expect(HtmlLocator.role("radio", { name: /^Option A/ }).pipe(Locator.inside(card)))
      .toBeChecked()
      .expect(submitBtn)
      .toBeDisabled()
      .childEmit(Checkbox, feat(1), toggled(true))
      .childEmit(Checkbox, feat(0), toggled(true))
      .expect(HtmlLocator.role("checkbox", { name: /^Feat 1/ }).pipe(Locator.inside(card)))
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
    s.resolve(RespondToApproval, Component.noop);

    // Typing into "Other" auto-selects it and submits the custom text; Decline sends deny with note
    const customInput = HtmlLocator.label('Other answer for "Which state store?"');
    const other = yield* pendingCard;
    other
      .type(customInput, "Custom SQLite")
      .expect(nth(HtmlLocator.role("radio", { name: "Other" }).pipe(Locator.inside(card)), 0))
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
    other.resolve(RespondToApproval, Component.noop);

    const declined = yield* pendingCard;
    declined
      .click(HtmlLocator.role("button", { name: "Decline with a reason" }))
      .resolve(HtmlCommand.Focus, { found: true })
      .type(HtmlLocator.role("textbox", { name: "Reason for denying AskUserQuestion" }), "Skip questions")
      .submit(HtmlLocator.role("form", { name: "Reason for denying AskUserQuestion" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(declined.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-q-1",
      decision: "deny",
      message: "Skip questions",
    });
    declined.resolve(RespondToApproval, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

/** The opened call of a tool with `input`, as Claude names and sends it. */
const openedInput = (name: string, input: unknown) =>
  openedToolCall({ item: toolCall(name, input, { output: "" }), provider: "claude", cwd: "/repo" });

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
    const s = yield* openedInput("multi_replace_file_content", {
      TargetFile: "/repo/src/a.ts",
      ReplacementChunks: [
        { TargetContent: "a", ReplacementContent: "b", AllowMultiple: true },
        { TargetContent: "same", ReplacementContent: "same" },
      ],
    });
    s.expect(Locator.text("2 edits"))
      .toExist()
      .expect(Locator.text("Edit 1 / 2"))
      .toExist()
      .expect(Locator.text("Edit 2 / 2"))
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
      .toHaveText(/src\/a\.ts.*1 keep2-old line2\+new line/)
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
      .expect(Locator.text("400 lines"))
      .toExist()
      .expect(Locator.testId("tool-write-preview"))
      .toHaveText(/line 400\n?$/);

    const long = yield* openedInput("Write", { file_path: "/repo/a.txt", content: lines(403) });
    long
      .expect(Locator.text("403 lines"))
      .toExist()
      .expect(Locator.text("… 3 more lines"))
      .toExist()
      .expect(Locator.testId("tool-write-preview"))
      .toHaveText(/line 400… 3 more lines$/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("calls that read and search show what they look for, and where", () => {
  Effect.gen(function* () {
    const cases: ReadonlyArray<readonly [string, unknown, string, ReadonlyArray<string>]> = [
      ["Read", { file_path: "/repo/a.ts", offset: 10, limit: 20 }, "tool-read-ref", ["a.ts", "offset 10", "limit 20"]],
      ["Read", { file_path: "/repo/a.pdf", pages: "1-5" }, "tool-read-ref", ["a.pdf", "pages 1-5"]],
      ["view_file", { AbsolutePath: "/repo/a.ts", StartLine: 5 }, "tool-read-ref", ["a.ts", "L5+"]],
      ["view_file", { AbsolutePath: "/repo/a.ts", StartLine: 5, EndLine: 9 }, "tool-read-ref", ["a.ts", "L5-9"]],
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
    // The timeline has a line for a subagent instead of its call.
    const request = approval("Agent", {
      description: "Find the bug",
      prompt: "Look in src",
      subagent_type: "Explore",
      name: "scout",
      model: "haiku",
      isolation: "worktree",
      run_in_background: true,
    });
    const agent = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: request,
      connected: true,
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
      ["completed", "Done"],
      ["in_progress", "In progress"],
      ["failed", "Failed"],
      ["skipped", "Skipped"],
      ["pending", "Pending"],
    ] as const;
    const s = yield* openedInput("TodoWrite", {
      todos: statuses.map(([status]) => ({ content: `Item ${status}`, status })),
    });
    const rows = s.all(HtmlLocator.role("listitem").pipe(Locator.inside(Locator.testId("tool-todo-list"))));
    expect(rows.map(Locator.textOf)).toEqual(statuses.map(([status, label]) => `${label}Item ${status}`));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a task that is added or changed says what it is about", () => {
  Effect.gen(function* () {
    const task = Locator.testId("tool-task");
    const added = yield* openedInput("TaskCreate", { subject: "Fix the login", description: "The token expires." });
    added.expect(task).toHaveText("Fix the loginThe token expires.");
    const changed = yield* openedInput("TaskUpdate", { taskId: "2", status: "completed" });
    changed.expect(task).toHaveText("#2 Done");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a question is shown with its options", () => {
  Effect.gen(function* () {
    const s = yield* openedInput("AskUserQuestion", {
      questions: [
        {
          question: "Which store?",
          header: "Store",
          options: [{ label: "A", description: "In memory" }, { label: "B" }],
          multiSelect: true,
        },
      ],
    });
    s.expect(Locator.testId("tool-ask-question")).toHaveText("StoreWhich store?Multi-select○ A— In memory○ B");
  }).pipe(Effect.scoped, Effect.runSync);
});
