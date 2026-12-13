import { expect, test } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { Component } from "effect/ui"
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { AppNoDeps } from "../src/renderer/App"
import {
  InterruptThread,
  PickDirectory,
  RespondToApproval,
  ResumeThread,
  SendTurn,
  SetPermissionMode,
  StartThread,
  StopThread,
} from "../src/renderer/Commands"
import { DesktopBridge } from "../src/renderer/DesktopBridge"
import { LiveWorkspace } from "../src/renderer/LiveWorkspace"
import { ThreadPanelNoDeps } from "../src/renderer/ThreadPanel"
import { emptyWorkspace, type ThreadState, type WorkspaceState } from "../src/renderer/WorkspaceState"

const nth = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${index}]`, (root) => {
    const hit = locator.all(root)[index]
    return hit ? [hit] : []
  })

const makeThread = (overrides: Partial<ThreadState> = {}): ThreadState => ({
  threadId: "t1",
  provider: "claude",
  cwd: "/Users/me/ade",
  model: "claude-sonnet-4-5",
  permissionMode: "default",
  providerSessionId: "ps-1",
  status: "idle",
  activeTurnId: null,
  createdSeq: 1,
  startedAt: "2026-12-13T10:00:01.000Z",
  updatedAt: "2026-12-13T10:00:01.000Z",
  lastSeq: 1,
  items: [],
  pendingApprovals: [],
  ...overrides,
})

test("App shows initial connecting state before workspace loads", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, { initialCwd: "/workspace" })
    s.keepPending("workspace")
      .expect(HtmlLocator.role("status")).toHaveText("Connecting…")
      .expect(HtmlLocator.role("status")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("button", { name: "Start Thread" })).toBeDisabled()
      .expect(HtmlLocator.role("heading", { name: "Connecting to server" })).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App browses directory, selects permission mode, and starts a thread when connected", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, { initialCwd: "/workspace" })
    const cwdInput = HtmlLocator.label("Working directory")
    const modelInput = HtmlLocator.label("Model (optional)")
    const modeSelect = HtmlLocator.label("Permission mode")
    const browseBtn = HtmlLocator.role("button", { name: "Browse" })
    const startBtn = HtmlLocator.role("button", { name: "Start Thread" })

    s.loaded("workspace", emptyWorkspace)
      .expect(HtmlLocator.role("status")).toHaveText("Connected")
      .expect(cwdInput).toHaveValue("/workspace")
      .expect(startBtn).toBeDisabled(false)
      .click(browseBtn)
      .expectExact(PickDirectory)
      .resolve(PickDirectory, "/Users/me/project")
      .expect(cwdInput).toHaveValue("/Users/me/project")
      .type(modelInput, "claude-opus-4-5")
      .change(modeSelect, "auto")
      .expect(modeSelect).toHaveValue("auto")
      .click(startBtn)
      .expectExact(StartThread)
    expect(s.pending[0]?.command.args).toEqual({
      provider: "claude",
      cwd: "/Users/me/project",
      model: "claude-opus-4-5",
      permissionMode: "auto",
    })
    s.resolve(StartThread, { threadId: "t-new" })
      .expect(HtmlLocator.role("heading", { name: "Starting thread…" })).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App renders threads with status and approval count badge", () => {
  const thread = makeThread({
    status: "running",
    pendingApprovals: [
      {
        requestId: "req-1",
        toolName: "Bash",
        inputJson: '{"command":"ls"}',
        reason: null,
        at: "2026-12-13T10:00:05.000Z",
      },
    ],
  })
  const workspace: WorkspaceState = {
    lastSeq: 5,
    threads: new Map([[thread.threadId, thread]]),
  }

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, { initialCwd: "/workspace" })
    s.loaded("workspace", workspace)
      .expect(Locator.text("1 approval")).toExist()
      .expect(HtmlLocator.role("button", { name: /ade/ })).toHaveAttribute("aria-current", "true")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel sends on Enter, ignores Shift+Enter, and clears draft on success", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: makeThread(),
      connected: true,
    })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })
    const sendBtn = HtmlLocator.role("button", { name: "Send" })

    s.expect(sendBtn).toBeDisabled()
      .type(messageBox, "Inspect src/index.ts")
      .expect(sendBtn).toBeDisabled(false)
      .keydown(messageBox, "Enter", { shift: true })
      .expectIgnored()
      .expectNone()
      .keydown(messageBox, "Enter")
      .expectExact(SendTurn)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", text: "Inspect src/index.ts" })
    s.resolve(SendTurn, { turnId: "turn-1" })
      .expect(messageBox).toHaveValue("")
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel supports interrupt, approval allow/deny with reason, and stop", () => {
  const runningThread = makeThread({
    status: "running",
    activeTurnId: "turn-1",
    pendingApprovals: [
      {
        requestId: "req-1",
        toolName: "Bash",
        inputJson: '{\n  "command": "rm -rf tmp"\n}',
        reason: "Needs shell permission",
        at: "2026-12-13T10:00:02.000Z",
      },
      {
        requestId: "req-2",
        toolName: "Write",
        inputJson: '{\n  "path": "a.txt"\n}',
        reason: null,
        at: "2026-12-13T10:00:03.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: runningThread,
      connected: true,
    })

    const denyInput = HtmlLocator.label("Deny reason for Bash")
    const denyButtons = s.all(HtmlLocator.role("button", { name: "Deny" }))
    const allowButtons = s.all(HtmlLocator.role("button", { name: "Allow" }))
    expect(denyButtons).toHaveLength(2)
    expect(allowButtons).toHaveLength(2)

    s.type(denyInput, "Too risky")
      .click(nth(HtmlLocator.role("button", { name: "Deny" }), 0))
      .expectExact(RespondToApproval)
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-1",
      decision: "deny",
      message: "Too risky",
    })
    s.resolve(RespondToApproval, { requestId: "req-1" })
      .click(nth(HtmlLocator.role("button", { name: "Allow" }), 1))
      .expectExact(RespondToApproval)
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-2",
      decision: "allow",
      message: null,
    })
    s.resolve(RespondToApproval, { requestId: "req-2" })
      .click(HtmlLocator.role("button", { name: "Interrupt" }))
      .expectExact(InterruptThread)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" })
    s.resolve(InterruptThread, { threadId: "t1" })
      .click(HtmlLocator.role("button", { name: "Stop Thread" }))
      .expectExact(StopThread)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" })
    s.resolve(StopThread, { threadId: "t1" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel disables composer and allows resuming when thread is stopped", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, {
      thread: makeThread({ status: "stopped" }),
      connected: true,
    })
    s.expect(HtmlLocator.role("textbox", { name: "Message" })).toBeDisabled()
      .expect(HtmlLocator.role("button", { name: "Send" })).toBeDisabled()
      .expect(HtmlLocator.role("button", { name: "Stop Thread" })).toBeAbsent()
      .expect(HtmlLocator.role("combobox", { name: "Permission mode" })).toBeDisabled()
      .click(HtmlLocator.role("button", { name: "Resume Thread" }))
      .expectExact(ResumeThread)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" })
    s.resolve(ResumeThread, { threadId: "t1" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders Markdown, thinking cards, subagent badges, and switches permission mode", () => {
  const thread = makeThread({
    items: [
      {
        _tag: "Thinking",
        id: "seq-2",
        turnId: "turn-1",
        text: "Inspecting workspace first",
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      {
        _tag: "AssistantMessage",
        id: "seq-3",
        turnId: "turn-1",
        text: "# Summary\n\n- Check [docs](https://example.com)\n\n```ts\nconst x = 1\n```\n\n<div>raw</div>",
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:03.000Z",
      },
      {
        _tag: "AssistantMessage",
        id: "seq-4",
        turnId: "turn-1",
        text: "Subagent **result**",
        streaming: false,
        parentToolUseId: "tu-agent",
        at: "2026-12-13T10:00:04.000Z",
      },
      {
        _tag: "ToolCall",
        id: "seq-5",
        turnId: "turn-1",
        toolUseId: "tu-sub-1",
        name: "Read",
        inputJson: "{}",
        status: "completed",
        output: "ok",
        parentToolUseId: "tu-agent",
        at: "2026-12-13T10:00:05.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })
    const modeSelect = HtmlLocator.role("combobox", { name: "Permission mode" })

    const modeOptions = s.all(HtmlLocator.role("option").pipe(Locator.inside(modeSelect)))
    expect(modeOptions.map((o) => o.attrs?.["value"])).toEqual([
      "default",
      "acceptEdits",
      "auto",
      "plan",
      "dontAsk",
      "bypassPermissions",
    ])

    s.expect(Locator.text("Thinking")).toExist()
      .expect(Locator.text("Inspecting workspace first")).toExist()
      .expect(HtmlLocator.role("heading", { name: "Summary" })).toExist()
      .expect(HtmlLocator.role("heading", { name: "Summary" })).toHaveAttribute("class", /\S/)
      .expect(Locator.testId("md-code-header")).toHaveText("ts")
      .expect(HtmlLocator.role("link", { name: "docs" })).toHaveAttributes({
        href: "https://example.com",
        target: "_blank",
        rel: "noopener noreferrer",
      })
      .expect(Locator.text("Subagent")).toExist()
      .expect(Locator.testId("badge-subagent")).toHaveText("subagent")
      .change(modeSelect, "bypassPermissions")
      .expectExact(SetPermissionMode)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", permissionMode: "bypassPermissions" })
    s.resolve(SetPermissionMode, { permissionMode: "bypassPermissions" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel safely renders incomplete Markdown code fences during streaming", () => {
  const thread = makeThread({
    status: "running",
    items: [
      {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Here is partial code:\n```ts\nconst partial = 42",
        streaming: true,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })
    s.expect(Locator.text("const partial = 42")).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App preserves per-thread drafts across thread switches via bound ThreadPanel children", async () => {
  const fakeWorkspace: WorkspaceState = {
    lastSeq: 2,
    threads: new Map([
      ["t1", makeThread({ threadId: "t1", cwd: "/tmp/repo-one", createdSeq: 1 })],
      ["t2", makeThread({ threadId: "t2", cwd: "/tmp/repo-two", createdSeq: 2 })],
    ]),
  }

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(fakeWorkspace), Stream.never)),
        StartThread.toLayer(() => Effect.succeed({ threadId: "t-new" })),
        PickDirectory.toLayer(() => Effect.succeed(null)),
      ),
    ),
  )

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({ serverUrl: "http://127.0.0.1:4100", defaultCwd: "/tmp" }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(AppTest, { initialCwd: "/tmp" })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })

    // t2 has createdSeq: 2 so it is active initially
    yield* play.expect(HtmlLocator.role("heading", { name: "repo-two" })).toExist()
    yield* play.type(messageBox, "Draft for repo-two")

    // Switch to repo-one -> clean draft, type a separate draft
    yield* play.click(HtmlLocator.role("button", { name: /repo-one/ }))
    yield* play.expect(HtmlLocator.role("heading", { name: "repo-one" })).toExist()
    yield* play.expect(messageBox).toHaveValue("")
    yield* play.type(messageBox, "Draft for repo-one")

    // Switch back to repo-two -> its draft is still intact
    yield* play.click(HtmlLocator.role("button", { name: /repo-two/ }))
    yield* play.expect(HtmlLocator.role("heading", { name: "repo-two" })).toExist()
    yield* play.expect(messageBox).toHaveValue("Draft for repo-two")

    // Switch back to repo-one -> its draft is still intact too
    yield* play.click(HtmlLocator.role("button", { name: /repo-one/ }))
    yield* play.expect(messageBox).toHaveValue("Draft for repo-one")
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise)
})

test("App switches provider to Antigravity, narrows permission modes, and resets unsupported mode", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, { initialCwd: "/workspace" })
    const providerSelect = HtmlLocator.label("Provider")
    const modeSelect = HtmlLocator.label("Permission mode")
    const startBtn = HtmlLocator.role("button", { name: "Start Thread" })

    s.loaded("workspace", emptyWorkspace)
      .change(modeSelect, "dontAsk")
      .expect(modeSelect).toHaveValue("dontAsk")
      .change(providerSelect, "antigravity")
      .expect(providerSelect).toHaveValue("antigravity")
      .expect(modeSelect).toHaveValue("default")

    const modeOptions = s.all(HtmlLocator.role("option").pipe(Locator.inside(modeSelect)))
    expect(modeOptions.map((o) => o.attrs?.["value"])).toEqual([
      "default",
      "acceptEdits",
      "auto",
      "plan",
      "bypassPermissions",
    ])

    s.change(modeSelect, "bypassPermissions")
      .click(startBtn)
      .expectExact(StartThread)
    expect(s.pending[0]?.command.args).toEqual({
      provider: "antigravity",
      cwd: "/workspace",
      model: null,
      permissionMode: "bypassPermissions",
    })
    s.resolve(StartThread, { threadId: "t-agy" })
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders Antigravity role label, placeholder, and supported permission modes", () => {
  const thread = makeThread({
    provider: "antigravity",
    model: "gemini-4-neon-high",
    items: [
      {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Hello from Antigravity",
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })
    const modeSelect = HtmlLocator.role("combobox", { name: "Permission mode" })
    const messageBox = HtmlLocator.role("textbox", { name: "Message" })

    const modeOptions = s.all(HtmlLocator.role("option").pipe(Locator.inside(modeSelect)))
    expect(modeOptions.map((o) => o.attrs?.["value"])).toEqual([
      "default",
      "acceptEdits",
      "auto",
      "plan",
      "bypassPermissions",
    ])

    s.expect(Locator.testId("thread-provider")).toHaveText("Antigravity")
      .expect(Locator.testId("msg-role")).toHaveText("Antigravity")
      .expect(messageBox).toHaveAttribute(
        "placeholder",
        "Ask Antigravity to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)",
      )
  }).pipe(Effect.scoped, Effect.runSync)
})

test("ThreadPanel renders Markdown tables, lists, and blockquotes with StyleX classes", () => {
  const thread = makeThread({
    items: [
      {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: [
          "> Important note",
          "",
          "- First item",
          "- Second item",
          "",
          "| Name | Status |",
          "| :--- | ---: |",
          "| build | ok |",
        ].join("\n"),
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
    ],
  })

  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ThreadPanelNoDeps, { thread, connected: true })
    s.expect(HtmlLocator.role("blockquote")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("list")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("table")).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("columnheader", { name: "Name" })).toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("cell", { name: "ok" })).toHaveAttribute("class", /\S/)
  }).pipe(Effect.scoped, Effect.runSync)
})
