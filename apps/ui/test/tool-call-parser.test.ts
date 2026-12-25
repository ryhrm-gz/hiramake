import { expect, test } from "bun:test";
import { computeTextDiff, formatToolPath, parseToolInput, summarizeToolInput } from "../src/parsers/ToolCallParser";

test("formatToolPath relativizes paths inside cwd and preserves outside paths", () => {
  expect(formatToolPath("/Users/me/hiramake/src/index.ts", "/Users/me/hiramake")).toBe("src/index.ts");
  expect(formatToolPath("/Users/me/hiramake/src/index.ts", "/Users/me/hiramake/")).toBe("src/index.ts");
  expect(formatToolPath("/Users/me/hiramake", "/Users/me/hiramake")).toBe(".");
  expect(formatToolPath("/Users/me/hiramake-other/src/index.ts", "/Users/me/hiramake")).toBe(
    "/Users/me/hiramake-other/src/index.ts",
  );
  expect(formatToolPath("/Users/me/hiramake/src/index.ts")).toBe("/Users/me/hiramake/src/index.ts");
  expect(formatToolPath("src/index.ts", "/Users/me/hiramake")).toBe("src/index.ts");
});

test("computeTextDiff computes context, deletions, additions, and normalizes CRLF", () => {
  const oldText = "const a = 1\r\nconst b = 2\r\nconst c = 3";
  const newText = "const a = 1\nconst b = 20\nconst d = 4\nconst c = 3";

  const diff = computeTextDiff(oldText, newText);
  expect(diff.additions).toBe(2);
  expect(diff.deletions).toBe(1);
  expect(diff.rows).toEqual([
    { _tag: "Line", kind: "context", text: "const a = 1" },
    { _tag: "Line", kind: "delete", text: "const b = 2" },
    { _tag: "Line", kind: "add", text: "const b = 20" },
    { _tag: "Line", kind: "add", text: "const d = 4" },
    { _tag: "Line", kind: "context", text: "const c = 3" },
  ]);

  const oneToOne = computeTextDiff(
    "const a = 1\r\nconst count = 1\r\nconst c = 3",
    "const a = 1\nconst count = 2\nconst c = 3",
  );
  expect(oneToOne.rows).toEqual([
    { _tag: "Line", kind: "context", text: "const a = 1" },
    {
      _tag: "Line",
      kind: "delete",
      text: "const count = 1",
      segments: [
        { text: "const count = ", changed: false },
        { text: "1", changed: true },
      ],
    },
    {
      _tag: "Line",
      kind: "add",
      text: "const count = 2",
      segments: [
        { text: "const count = ", changed: false },
        { text: "2", changed: true },
      ],
    },
    { _tag: "Line", kind: "context", text: "const c = 3" },
  ]);
});

test("computeTextDiff handles pure insertion, pure deletion, and identical text", () => {
  const inserted = computeTextDiff("", "line 1\nline 2");
  expect(inserted).toEqual({
    additions: 2,
    deletions: 0,
    rows: [
      { _tag: "Line", kind: "add", text: "line 1" },
      { _tag: "Line", kind: "add", text: "line 2" },
    ],
  });

  const deleted = computeTextDiff("line 1\nline 2", "");
  expect(deleted).toEqual({
    additions: 0,
    deletions: 2,
    rows: [
      { _tag: "Line", kind: "delete", text: "line 1" },
      { _tag: "Line", kind: "delete", text: "line 2" },
    ],
  });

  const sameShort = computeTextDiff("a\nb\nc", "a\nb\nc");
  expect(sameShort).toEqual({
    additions: 0,
    deletions: 0,
    rows: [
      { _tag: "Line", kind: "context", text: "a" },
      { _tag: "Line", kind: "context", text: "b" },
      { _tag: "Line", kind: "context", text: "c" },
    ],
  });

  const manySame = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
  const sameLong = computeTextDiff(manySame, manySame);
  expect(sameLong.additions).toBe(0);
  expect(sameLong.deletions).toBe(0);
  expect(sameLong.rows).toHaveLength(7);
  expect(sameLong.rows[6]).toEqual({ _tag: "Collapsed", count: 6 });
});

test("computeTextDiff highlights intraline Unicode safely and skips unrelated lines", () => {
  const unicodeDiff = computeTextDiff('const label = "🎉 hello"', 'const label = "🎉 world"');
  expect(unicodeDiff.rows[0]).toEqual({
    _tag: "Line",
    kind: "delete",
    text: 'const label = "🎉 hello"',
    segments: [
      { text: 'const label = "🎉 ', changed: false },
      { text: "hello", changed: true },
      { text: '"', changed: false },
    ],
  });
  expect(unicodeDiff.rows[1]).toEqual({
    _tag: "Line",
    kind: "add",
    text: 'const label = "🎉 world"',
    segments: [
      { text: 'const label = "🎉 ', changed: false },
      { text: "world", changed: true },
      { text: '"', changed: false },
    ],
  });

  const unrelated = computeTextDiff("alpha beta gamma", "1234567890");
  expect(unrelated.rows).toEqual([
    { _tag: "Line", kind: "delete", text: "alpha beta gamma" },
    { _tag: "Line", kind: "add", text: "1234567890" },
  ]);
});

test("computeTextDiff collapses long leading, middle, and trailing context runs", () => {
  const oldLines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
  const newLines = [...oldLines];
  newLines[7] = "line 8 changed";
  newLines[22] = "line 23 changed";

  const diff = computeTextDiff(oldLines.join("\n"), newLines.join("\n"));
  expect(diff.additions).toBe(2);
  expect(diff.deletions).toBe(2);

  const collapsed = diff.rows.filter((r) => r._tag === "Collapsed");
  expect(collapsed).toEqual([
    { _tag: "Collapsed", count: 4 }, // lines 1-4 collapsed, keeping 5-7 before line 8
    { _tag: "Collapsed", count: 8 }, // lines 12-19 collapsed between 9-11 and 20-22
    { _tag: "Collapsed", count: 4 }, // lines 27-30 collapsed after 24-26
  ]);
});

test("computeTextDiff takes a line end at the end for the end of a line, not for one more", () => {
  expect(computeTextDiff("", "a\nb\n")).toMatchObject({ additions: 2, deletions: 0 });
  expect(computeTextDiff("a\n", "a\nb\n")).toMatchObject({ additions: 1, deletions: 0 });
  // A line end that is added is a change
  expect(computeTextDiff("a", "a\n")).toMatchObject({ additions: 1, deletions: 0 });
});

test("computeTextDiff falls back cleanly when diff exceeds DP cell budget", () => {
  const oldLines = Array.from({ length: 600 }, (_, i) => `old-${i}`);
  const newLines = Array.from({ length: 600 }, (_, i) => `new-${i}`);
  const diff = computeTextDiff(oldLines.join("\n"), newLines.join("\n"));
  expect(diff.deletions).toBe(600);
  expect(diff.additions).toBe(600);
  expect(diff.rows).toHaveLength(1200);
});

test("parseToolInput and summarizeToolInput handle Claude tools", () => {
  const cwd = "/Users/me/hiramake";

  const editParsed = parseToolInput(
    "Edit",
    JSON.stringify({
      file_path: "/Users/me/hiramake/src/app.ts",
      old_string: "const count = 1",
      new_string: "const count = 2\nconst extra = true",
      replace_all: true,
    }),
  );
  expect(editParsed._tag).toBe("Edit");
  if (editParsed._tag === "Edit") {
    expect(editParsed.filePath).toBe("/Users/me/hiramake/src/app.ts");
    expect(editParsed.edits).toHaveLength(1);
    expect(editParsed.edits[0]?.replaceAll).toBe(true);
    expect(editParsed.totalAdditions).toBe(2);
    expect(editParsed.totalDeletions).toBe(1);
  }
  expect(summarizeToolInput(editParsed, cwd)).toEqual({
    subtitle: "src/app.ts",
    additions: 2,
    deletions: 1,
  });

  const multiEditParsed = parseToolInput(
    "MultiEdit",
    JSON.stringify({
      file_path: "/Users/me/hiramake/src/multi.ts",
      edits: [
        { old_string: "a", new_string: "b" },
        { old_string: "c", new_string: "d", replace_all: true },
      ],
    }),
  );
  expect(multiEditParsed._tag).toBe("Edit");
  expect(summarizeToolInput(multiEditParsed, cwd)).toEqual({
    subtitle: "src/multi.ts (2 件の編集)",
    additions: 2,
    deletions: 2,
  });

  const bashParsed = parseToolInput(
    "Bash",
    JSON.stringify({
      command: "git status\ngit diff --stat",
      description: "Check git status and diff",
      timeout: 5000,
      run_in_background: true,
      dangerouslyDisableSandbox: true,
      allowed_domains: ["registry.npmjs.org"],
    }),
  );
  expect(bashParsed).toEqual({
    _tag: "Bash",
    command: "git status\ngit diff --stat",
    description: "Check git status and diff",
    cwd: null,
    timeoutMs: 5000,
    background: true,
    dangerouslyDisableSandbox: true,
    allowedDomains: ["registry.npmjs.org"],
  });
  expect(summarizeToolInput(bashParsed, cwd)).toEqual({
    subtitle: "$ git status (+1 行)",
    additions: null,
    deletions: null,
  });

  const writeWithContent = parseToolInput(
    "Write",
    JSON.stringify({ file_path: "/Users/me/hiramake/new.ts", content: "a\nb\nc" }),
  );
  expect(writeWithContent).toEqual({
    _tag: "Write",
    filePath: "/Users/me/hiramake/new.ts",
    content: "a\nb\nc",
    lineCount: 3,
    overwrite: false,
    append: false,
  });
  expect(summarizeToolInput(writeWithContent, cwd).subtitle).toBe("new.ts (3 行)");

  const writeWholeLines = parseToolInput("Write", JSON.stringify({ file_path: "a.txt", content: "a\nb\n" }));
  expect(writeWholeLines).toMatchObject({ lineCount: 2 });

  const writePathOnly = parseToolInput("Write", JSON.stringify({ path: "a.txt" }));
  expect(writePathOnly).toEqual({
    _tag: "Write",
    filePath: "a.txt",
    content: null,
    lineCount: null,
    overwrite: false,
    append: false,
  });

  const readOffset = parseToolInput(
    "Read",
    JSON.stringify({ file_path: "/Users/me/hiramake/README.md", offset: 10, limit: 50 }),
  );
  expect(summarizeToolInput(readOffset, cwd).subtitle).toBe("README.md (offset 10, limit 50)");

  const readPages = parseToolInput("Read", JSON.stringify({ file_path: "/Users/me/hiramake/spec.pdf", pages: "1-5" }));
  expect(summarizeToolInput(readPages, cwd).subtitle).toBe("spec.pdf (pages 1-5)");

  const grepParsed = parseToolInput(
    "Grep",
    JSON.stringify({ pattern: "ToolCall", path: "/Users/me/hiramake/apps", glob: "*.ts", "-i": true, multiline: true }),
  );
  expect(grepParsed).toEqual({
    _tag: "Grep",
    pattern: "ToolCall",
    path: "/Users/me/hiramake/apps",
    glob: "*.ts",
    fileType: null,
    outputMode: null,
    caseInsensitive: true,
    multiline: true,
  });
  expect(summarizeToolInput(grepParsed, cwd).subtitle).toBe("/ToolCall/ in apps");

  const globParsed = parseToolInput("Glob", JSON.stringify({ pattern: "**/*.ts", path: "/Users/me/hiramake/apps" }));
  expect(summarizeToolInput(globParsed, cwd).subtitle).toBe("**/*.ts in apps");

  const fetchParsed = parseToolInput("WebFetch", JSON.stringify({ url: "https://example.com", prompt: "Summarize" }));
  expect(summarizeToolInput(fetchParsed, cwd).subtitle).toBe("https://example.com");

  const searchParsed = parseToolInput(
    "WebSearch",
    JSON.stringify({ query: "stylex rspack", allowed_domains: ["stylexjs.com"], blocked_domains: ["spam.test"] }),
  );
  expect(summarizeToolInput(searchParsed, cwd).subtitle).toBe('"stylex rspack"');

  const agentParsed = parseToolInput(
    "Agent",
    JSON.stringify({
      description: "Explore codebase",
      prompt: "Find all tests",
      subagent_type: "research",
      model: "sonnet",
      isolation: "worktree",
      run_in_background: true,
      name: "explorer",
    }),
  );
  expect(summarizeToolInput(agentParsed, cwd).subtitle).toBe("Explore codebase");

  const notebookParsed = parseToolInput(
    "NotebookEdit",
    JSON.stringify({
      notebook_path: "/Users/me/hiramake/analysis.ipynb",
      edit_mode: "replace",
      cell_type: "code",
      cell_id: "cell-1",
      new_source: "print(1)",
    }),
  );
  expect(summarizeToolInput(notebookParsed, cwd).subtitle).toBe("analysis.ipynb (replace)");

  const todoParsed = parseToolInput(
    "TodoWrite",
    JSON.stringify({
      todos: [
        { content: "Parse inputs", status: "completed", activeForm: "Parsing" },
        { content: "Render diff", status: "in_progress", activeForm: "Rendering" },
      ],
    }),
  );
  expect(summarizeToolInput(todoParsed, cwd).subtitle).toBe("1/2 完了");
});

test("parseToolInput and summarizeToolInput handle Antigravity tools, patches, and fallbacks", () => {
  const cwd = "/Users/me/hiramake";

  const runCmd = parseToolInput(
    "run_command",
    JSON.stringify({
      CommandLine: "bun test",
      toolSummary: "Run test suite",
      IsDaemon: true,
      Cwd: "/Users/me/hiramake",
    }),
  );
  expect(runCmd).toEqual({
    _tag: "Bash",
    command: "bun test",
    description: "Run test suite",
    cwd: "/Users/me/hiramake",
    timeoutMs: null,
    background: true,
    dangerouslyDisableSandbox: false,
    allowedDomains: [],
  });

  const editSingle = parseToolInput(
    "edit_file",
    JSON.stringify({ Path: "/Users/me/hiramake/a.ts", Target: "old", Replacement: "new" }),
  );
  expect(editSingle._tag).toBe("Edit");
  expect(summarizeToolInput(editSingle, cwd)).toEqual({ subtitle: "a.ts", additions: 1, deletions: 1 });

  const editMulti = parseToolInput(
    "edit_file",
    JSON.stringify({
      Path: "/Users/me/hiramake/a.ts",
      Edits: [
        { Target: "one", Replacement: "two" },
        { Target: "three", Replacement: "four" },
      ],
    }),
  );
  expect(editMulti._tag).toBe("Edit");
  expect(summarizeToolInput(editMulti, cwd)).toEqual({ subtitle: "a.ts (2 件の編集)", additions: 2, deletions: 2 });

  const replaceContent = parseToolInput(
    "replace_file_content",
    JSON.stringify({
      TargetFile: "/Users/me/hiramake/b.ts",
      TargetContent: "x",
      ReplacementContent: "y",
      AllowMultiple: true,
    }),
  );
  expect(replaceContent._tag).toBe("Edit");
  if (replaceContent._tag === "Edit") {
    expect(replaceContent.edits[0]?.replaceAll).toBe(true);
  }

  const writeFile = parseToolInput(
    "write_file",
    JSON.stringify({ Path: "/Users/me/hiramake/c.ts", Content: "export {}", Overwrite: true, Append: false }),
  );
  expect(writeFile).toEqual({
    _tag: "Write",
    filePath: "/Users/me/hiramake/c.ts",
    content: "export {}",
    lineCount: 1,
    overwrite: true,
    append: false,
  });

  const readFile = parseToolInput(
    "read_file",
    JSON.stringify({ Path: "/Users/me/hiramake/d.ts", StartLine: 10, EndLine: 25 }),
  );
  expect(summarizeToolInput(readFile, cwd).subtitle).toBe("d.ts:L10-25");

  const searchWeb = parseToolInput("search_web", JSON.stringify({ query: "effect ui", domain: "effect.website" }));
  expect(searchWeb).toEqual({
    _tag: "WebSearch",
    query: "effect ui",
    allowedDomains: ["effect.website"],
    blockedDomains: [],
  });

  const subagent = parseToolInput(
    "invoke_subagent",
    JSON.stringify({ TypeName: "research", Role: "Codebase Researcher", Prompt: "Check files", Workspace: "inherit" }),
  );
  expect(subagent._tag).toBe("Agent");
  expect(summarizeToolInput(subagent, cwd).subtitle).toBe("Codebase Researcher");

  const steps = parseToolInput(
    "update_steps",
    JSON.stringify({
      steps: [
        { title: "Step 1", status: "done" },
        { title: "Step 2", status: "in_progress" },
      ],
    }),
  );
  expect(summarizeToolInput(steps, cwd).subtitle).toBe("1/2 完了");

  const patchExplicit = parseToolInput(
    "apply_patch",
    JSON.stringify({ file_path: "/Users/me/hiramake/p.ts", patch: "@@ -1 +1 @@\n-a\n+b" }),
  );
  expect(patchExplicit._tag).toBe("Patch");
  expect(summarizeToolInput(patchExplicit, cwd).subtitle).toBe("p.ts");

  // ACP title-based tool fallback and MCP opt-out
  const acpTitleBash = parseToolInput("echo hello", JSON.stringify({ CommandLine: "echo hello" }));
  expect(acpTitleBash._tag).toBe("Bash");

  const acpTitlePatch = parseToolInput("Update file", JSON.stringify({ diff: "@@ -1 +1 @@\n-a\n+b" }));
  expect(acpTitlePatch._tag).toBe("Patch");

  const mcpTool = parseToolInput("mcp__github__run", JSON.stringify({ command: "echo nope" }));
  expect(mcpTool._tag).toBe("Raw");

  // Missing required fields or invalid JSON safely fall back to Raw
  expect(parseToolInput("Read", "{}")._tag).toBe("Raw");
  expect(parseToolInput("Bash", "{}")._tag).toBe("Raw");
  expect(parseToolInput("Edit", "{not valid json")._tag).toBe("Raw");
});

test("parseToolInput and summarizeToolInput handle AskUserQuestion and ask_question", () => {
  const claudeQuestion = parseToolInput(
    "AskUserQuestion",
    JSON.stringify({
      questions: [
        {
          question: "Which auth approach?",
          header: "Auth",
          options: [
            { label: "OAuth2", description: "Standard flow", preview: "GET /oauth/authorize" },
            { label: "API Key", description: "Header token" },
          ],
          multiSelect: false,
        },
        {
          question: "Which modules to enable?",
          options: [
            { label: "Billing", description: "Stripe" },
            { label: "Audit", description: "Activity log" },
          ],
          multiSelect: true,
        },
      ],
      answers: {
        "Which auth approach?": "OAuth2",
      },
    }),
  );
  expect(claudeQuestion).toEqual({
    _tag: "AskQuestion",
    questions: [
      {
        question: "Which auth approach?",
        header: "Auth",
        options: [
          { label: "OAuth2", description: "Standard flow", preview: "GET /oauth/authorize" },
          { label: "API Key", description: "Header token", preview: null },
        ],
        multiSelect: false,
      },
      {
        question: "Which modules to enable?",
        header: null,
        options: [
          { label: "Billing", description: "Stripe", preview: null },
          { label: "Audit", description: "Activity log", preview: null },
        ],
        multiSelect: true,
      },
    ],
    answers: { "Which auth approach?": "OAuth2" },
  });
  expect(summarizeToolInput(claudeQuestion)).toEqual({
    subtitle: "2 件の質問",
    additions: null,
    deletions: null,
  });

  const agyQuestion = parseToolInput(
    "ask_question",
    JSON.stringify({
      questions: [
        {
          question: "Select targets",
          options: ["macOS", "Linux"],
          is_multi_select: true,
        },
      ],
    }),
  );
  expect(agyQuestion).toEqual({
    _tag: "AskQuestion",
    questions: [
      {
        question: "Select targets",
        header: null,
        options: [
          { label: "macOS", description: null, preview: null },
          { label: "Linux", description: null, preview: null },
        ],
        multiSelect: true,
      },
    ],
    answers: null,
  });
  expect(summarizeToolInput(agyQuestion)).toEqual({
    subtitle: "Select targets",
    additions: null,
    deletions: null,
  });

  // Empty or invalid questions fall back to Raw
  expect(parseToolInput("AskUserQuestion", JSON.stringify({ questions: [] }))._tag).toBe("Raw");
  expect(
    parseToolInput("AskUserQuestion", JSON.stringify({ questions: [{ question: "Empty?", options: [] }] }))._tag,
  ).toBe("Raw");
});
