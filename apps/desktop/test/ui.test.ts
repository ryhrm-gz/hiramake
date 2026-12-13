import { expect, test } from "bun:test"
import { Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"
import { AppNoDeps } from "../src/renderer/App"
import {
  InterruptThread,
  PickDirectory,
  RespondToApproval,
  ResumeThread,
  SendTurn,
  StartThread,
  StopThread,
} from "../src/renderer/Commands"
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
      .expect(HtmlLocator.role("button", { name: "Start Thread" })).toBeDisabled()
      .expect(HtmlLocator.role("heading", { name: "Connecting to server" })).toExist()
  }).pipe(Effect.scoped, Effect.runSync)
})

test("App browses directory and starts a thread when connected", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, { initialCwd: "/workspace" })
    const cwdInput = HtmlLocator.label("Working directory")
    const modelInput = HtmlLocator.label("Model (optional)")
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
      .click(startBtn)
      .expectExact(StartThread)
    expect(s.pending[0]?.command.args).toEqual({ cwd: "/Users/me/project", model: "claude-opus-4-5" })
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
      .click(HtmlLocator.role("button", { name: "Resume Thread" }))
      .expectExact(ResumeThread)
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" })
    s.resolve(ResumeThread, { threadId: "t1" })
  }).pipe(Effect.scoped, Effect.runSync)
})
