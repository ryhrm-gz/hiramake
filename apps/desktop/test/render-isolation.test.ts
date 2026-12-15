import { expect, test } from "bun:test"
import { defaultSettings } from "@ade/protocol"
import { Effect, Layer, Queue, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import type { MessageLog } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Toaster } from "effect/ui/kit"
import { Locator, TestHost } from "effect/ui/testing"
import { AppNoDeps } from "../src/renderer/components/app/App"
import { AppMessage } from "../src/renderer/components/app/lib/AppModel"
import { GitDiffPanelNoDeps } from "../src/renderer/components/git/GitDiffPanel"
import { SettingsPanelNoDeps } from "../src/renderer/components/settings/SettingsPanel"
import { NewThreadPanelNoDeps } from "../src/renderer/components/thread/NewThreadPanel"
import { ThreadPanelNoDeps } from "../src/renderer/components/thread/ThreadPanel"
import {
  appCommandsLayer,
  providerModelsLayer,
  refreshProviderModelsLayer,
  startThreadLayer,
  threadCommandsLayer,
  updateSettingsLayer,
} from "../src/renderer/fixtures/commands"
import { gitLayer, makeGitStatus, modifiedFile, samplePatch, stagedFile } from "../src/renderer/fixtures/git"
import { makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../src/renderer/fixtures/terminal"
import {
  approval,
  assistantMessage,
  at,
  FIXTURE_CWD,
  makeProject,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
  userMessage,
} from "../src/renderer/fixtures/workspace"
import { CommandError, CopyText, ShowToast } from "../src/renderer/services/Commands"
import { RefreshWorktreeGit, WorktreeGitDiff, WorktreeGitStatus } from "../src/renderer/services/GitQueries"
import { LiveWorkspace } from "../src/renderer/state/LiveWorkspace"
import { applyStoredEvent, type WorkspaceState } from "../src/renderer/state/WorkspaceState"

/** Locates a Mounted instance path so zero-activity checks cannot pass vacuously. */
const mountedPath = (
  log: ReadonlyArray<MessageLog.Entry>,
  componentName: string,
  key?: string,
): string => {
  const match = log.find(
    (entry) =>
      entry._tag === "Mounted" &&
      entry.component.definition.name === componentName &&
      (key === undefined || entry.path.endsWith(`[${key}]`)),
  )
  expect(match).toBeDefined()
  if (match === undefined || match._tag !== "Mounted") {
    throw new Error(`Mounted entry not found for ${componentName}${key === undefined ? "" : `[${key}]`}`)
  }
  return match.path
}

type ActivityEntry = Extract<MessageLog.Entry, { readonly _tag: "PropsChanged" | "Update" }>

const activitySince = (
  log: ReadonlyArray<MessageLog.Entry>,
  since: number,
  path: string,
): ReadonlyArray<ActivityEntry> =>
  log
    .slice(since)
    .filter(
      (entry): entry is ActivityEntry =>
        (entry._tag === "PropsChanged" || entry._tag === "Update") && entry.path === path,
    )

const emptyHttpClientLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 204 })))),
)

test("ThreadPanel: typing in ThreadComposer isolates ThreadPanel, ThreadTimeline, TimelineItemView, and ApprovalCard", async () => {
  await Effect.gen(function*() {
    const thread = makeThread({
      status: "running",
      activeTurnId: "turn-1",
      items: [
        userMessage("Inspect workspace", { id: "seq-1" }),
        assistantMessage("Working on it", { id: "seq-2", turnId: "turn-1", streaming: true }),
      ],
      pendingApprovals: [approval("Bash", { command: "ls" }, { requestId: "req-1" })],
    })
    const play = yield* HtmlPlay.make(ThreadPanelNoDeps, { thread, connected: true })
    yield* play.expect(HtmlLocator.role("textbox", { name: "Message" })).toExist()

    const initialLog = play.root.log()
    const panelPath = mountedPath(initialLog, "ThreadPanel")
    const timelinePath = mountedPath(initialLog, "ThreadTimeline")
    const item1Path = mountedPath(initialLog, "TimelineItemView", "seq-1")
    const item2Path = mountedPath(initialLog, "TimelineItemView", "seq-2")
    const composerPath = mountedPath(initialLog, "ThreadComposer", "composer")
    const approvalPath = mountedPath(initialLog, "ApprovalCard", "req-1")
    const since = initialLog.length

    yield* play.type(HtmlLocator.role("textbox", { name: "Message" }), "hello")

    const afterLog = play.root.log()
    expect(activitySince(afterLog, since, composerPath).some((e) => e._tag === "Update")).toBe(true)
    expect(activitySince(afterLog, since, panelPath)).toHaveLength(0)
    expect(activitySince(afterLog, since, timelinePath)).toHaveLength(0)
    expect(activitySince(afterLog, since, item1Path)).toHaveLength(0)
    expect(activitySince(afterLog, since, item2Path)).toHaveLength(0)
    expect(activitySince(afterLog, since, approvalPath)).toHaveLength(0)
  }).pipe(
    Effect.scoped,
    Effect.provide(threadCommandsLayer.pipe(Layer.provideMerge(TestHost.layer()))),
    Effect.runPromise,
  )
})

test("ThreadPanel: streaming MessageDelta via setProps updates only the target TimelineItemView", async () => {
  await Effect.gen(function*() {
    const repoPath = FIXTURE_CWD
    const initialThread = makeThread({
      threadId: "t1",
      cwd: repoPath,
      status: "running",
      activeTurnId: "turn-1",
      items: [
        userMessage("Explain", { id: "seq-1" }),
        assistantMessage("Hello", { id: "seq-2", turnId: "turn-1", streaming: true }),
      ],
      pendingApprovals: [approval("Bash", { command: "ls" }, { requestId: "req-1" })],
    })
    const initialWorkspace = makeWorkspace({
      lastSeq: 2,
      projects: new Map([[repoPath, makeProject(repoPath)]]),
      worktrees: new Map(),
      threads: new Map([["t1", initialThread]]),
    })

    const play = yield* HtmlPlay.make(ThreadPanelNoDeps, { thread: initialThread, connected: true })
    yield* play.expect(Locator.text("Hello")).toExist()

    const initialLog = play.root.log()
    const item1Path = mountedPath(initialLog, "TimelineItemView", "seq-1")
    const item2Path = mountedPath(initialLog, "TimelineItemView", "seq-2")
    const composerPath = mountedPath(initialLog, "ThreadComposer", "composer")
    const approvalPath = mountedPath(initialLog, "ApprovalCard", "req-1")
    const since = initialLog.length

    const nextWorkspace = applyStoredEvent(initialWorkspace, {
      seq: 3,
      at: at(10),
      event: { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: " world" },
    })
    const nextThread = nextWorkspace.threads.get("t1")!

    play.root.setProps({ thread: nextThread, connected: true })
    yield* play.expect(Locator.text("Hello world")).toExist()

    const afterLog = play.root.log()
    expect(activitySince(afterLog, since, item2Path).some((e) => e._tag === "PropsChanged")).toBe(true)
    expect(activitySince(afterLog, since, item1Path)).toHaveLength(0)
    expect(activitySince(afterLog, since, composerPath)).toHaveLength(0)
    expect(activitySince(afterLog, since, approvalPath)).toHaveLength(0)
  }).pipe(
    Effect.scoped,
    Effect.provide(threadCommandsLayer.pipe(Layer.provideMerge(TestHost.layer()))),
    Effect.runPromise,
  )
})

test("ThreadPanel: typing in ApprovalCard[req-1] isolates sibling ApprovalCard[req-2] and ThreadPanel subtrees", async () => {
  await Effect.gen(function*() {
    const thread = makeThread({
      status: "running",
      activeTurnId: "turn-1",
      items: [userMessage("Check permissions", { id: "seq-1" })],
      pendingApprovals: [
        approval("Bash", { command: "rm -rf tmp" }, { requestId: "req-1" }),
        approval("Write", { path: "a.txt" }, { requestId: "req-2" }),
      ],
    })
    const play = yield* HtmlPlay.make(ThreadPanelNoDeps, { thread, connected: true })
    yield* play.expect(HtmlLocator.label("Deny reason for Bash")).toExist()

    const initialLog = play.root.log()
    const panelPath = mountedPath(initialLog, "ThreadPanel")
    const timelinePath = mountedPath(initialLog, "ThreadTimeline")
    const item1Path = mountedPath(initialLog, "TimelineItemView", "seq-1")
    const composerPath = mountedPath(initialLog, "ThreadComposer", "composer")
    const card1Path = mountedPath(initialLog, "ApprovalCard", "req-1")
    const card2Path = mountedPath(initialLog, "ApprovalCard", "req-2")
    const since = initialLog.length

    yield* play.type(HtmlLocator.label("Deny reason for Bash"), "Too risky")

    const afterLog = play.root.log()
    expect(activitySince(afterLog, since, card1Path).some((e) => e._tag === "Update")).toBe(true)
    expect(activitySince(afterLog, since, card2Path)).toHaveLength(0)
    expect(activitySince(afterLog, since, panelPath)).toHaveLength(0)
    expect(activitySince(afterLog, since, timelinePath)).toHaveLength(0)
    expect(activitySince(afterLog, since, item1Path)).toHaveLength(0)
    expect(activitySince(afterLog, since, composerPath)).toHaveLength(0)
  }).pipe(
    Effect.scoped,
    Effect.provide(threadCommandsLayer.pipe(Layer.provideMerge(TestHost.layer()))),
    Effect.runPromise,
  )
})

test("GitDiffPanel: filter typing and CopyText failure stay isolated between DiffFileList, DiffBodyView, and GitDiffPanel", async () => {
  const wtPath = "/Users/me/wt/feat"
  const status = makeGitStatus(wtPath, {
    branch: "feat",
    files: [stagedFile("src/staged.ts", "modified", 2, 1), modifiedFile("docs/notes.md", 3, 0)],
  })
  const diffTestLayer = Layer.mergeAll(
    WorktreeGitStatus.toLayer(() => Effect.succeed(status)),
    WorktreeGitDiff.toLayer(({ path, file, scope }) =>
      Effect.succeed({
        path,
        file,
        scope,
        patch: samplePatch(file),
        binary: false,
        truncated: false,
      }),
    ),
    RefreshWorktreeGit.toLayer(() => Effect.void),
    CopyText.toLayer(() => Effect.fail(new CommandError({ message: "Copy failed" }))),
    Layer.provideMerge(ShowToast.layer, Toaster.layer),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(GitDiffPanelNoDeps, {
      path: wtPath,
      title: "ade · feat",
      connected: true,
      active: true,
    })
    yield* play.expect(Locator.testId("diff-lines")).toExist()

    const initialLog = play.root.log()
    const panelPath = mountedPath(initialLog, "GitDiffPanel")
    const fileListPath = mountedPath(initialLog, "DiffFileList", "file-list")
    const diffBodyPath = mountedPath(initialLog, "DiffBodyView")

    const since1 = initialLog.length
    yield* play.type(HtmlLocator.role("searchbox", { name: "Filter changed files" }), "notes")
    const logAfterFilter = play.root.log()
    expect(activitySince(logAfterFilter, since1, fileListPath).some((e) => e._tag === "Update")).toBe(true)
    expect(activitySince(logAfterFilter, since1, panelPath)).toHaveLength(0)
    expect(activitySince(logAfterFilter, since1, diffBodyPath)).toHaveLength(0)

    const since2 = logAfterFilter.length
    yield* play.click(HtmlLocator.role("button", { name: "Copy file path" }))
    yield* play.expect(HtmlLocator.role("alert")).toHaveText(/Copy failed/)
    const logAfterCopyFail = play.root.log()
    expect(activitySince(logAfterCopyFail, since2, panelPath).some((e) => e._tag === "Update")).toBe(true)
    expect(activitySince(logAfterCopyFail, since2, fileListPath)).toHaveLength(0)
    expect(activitySince(logAfterCopyFail, since2, diffBodyPath)).toHaveLength(0)
  }).pipe(Effect.scoped, Effect.provide(diffTestLayer), Effect.runPromise)
})

test("App: live MessageDelta stream and ResizedTerminalDrawer isolate unrelated panels and shells", async () => {
  const repoPath = "/Users/me/ade"
  const wtPath = "/Users/me/wt/feat"
  const initialThread = makeThread({
    threadId: "t1",
    cwd: wtPath,
    status: "running",
    activeTurnId: "turn-1",
    createdSeq: 2,
    items: [
      userMessage("Inspect workspace", { id: "seq-1" }),
      assistantMessage("Hello", { id: "seq-2", turnId: "turn-1", streaming: true }),
    ],
  })
  const initialWorkspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([[repoPath, makeProject(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat", { createdSeq: 2 })]]),
    threads: new Map([["t1", initialThread]]),
  })

  await Effect.gen(function*() {
    const workspaceQueue = yield* Queue.unbounded<WorkspaceState>()
    const liveWorkspaceLayer = LiveWorkspace.toLayer(() =>
      Stream.concat(Stream.succeed(initialWorkspace), Stream.fromQueue(workspaceQueue)),
    )
    const appTestLayer = Layer.mergeAll(
      liveWorkspaceLayer,
      providerModelsLayer(sampleProviderCatalog),
      gitLayer({ status: makeGitStatus(wtPath) }),
      terminalsLayer([makeTerminalInfo("term-1", { cwd: wtPath })]),
      terminalSocketLayer(),
      appCommandsLayer({}),
      emptyHttpClientLayer,
    ).pipe(Layer.provideMerge(TestHost.layer()))

    yield* Effect.gen(function*() {
      const play = yield* HtmlPlay.make(AppNoDeps, {})
      yield* play.expect(HtmlLocator.role("button", { name: /^feat/ })).toExist()

      play.root.send(AppMessage.OpenedHistoryThread({ threadId: "t1" }))
      play.root.send(AppMessage.ToggledTerminal())
      yield* play.expect(Locator.text("Hello")).toExist()
      yield* play.expect(HtmlLocator.role("button", { name: "Hide terminal" })).toExist()

      const settledLog = play.root.log()
      const sidebarPath = mountedPath(settledLog, "Sidebar")
      const worktreeViewPath = mountedPath(settledLog, "WorktreeView", `worktree:${wtPath}`)
      const terminalPath = mountedPath(settledLog, "TerminalPanel", `terminal:${wtPath}`)
      const threadPanelPath = mountedPath(settledLog, "ThreadPanel", "t1")
      const composerPath = mountedPath(settledLog, "ThreadComposer", "composer")
      const item1Path = mountedPath(settledLog, "TimelineItemView", "seq-1")
      const item2Path = mountedPath(settledLog, "TimelineItemView", "seq-2")

      // Part A: push MessageDelta over LiveWorkspace stream
      const sinceDelta = settledLog.length
      const nextWorkspace = applyStoredEvent(initialWorkspace, {
        seq: 10,
        at: at(10),
        event: { _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: " world" },
      })
      yield* Queue.offer(workspaceQueue, nextWorkspace)
      yield* Effect.yieldNow
      yield* play.expect(Locator.text("Hello world")).toExist()

      const afterDeltaLog = play.root.log()
      expect(activitySince(afterDeltaLog, sinceDelta, item2Path).some((e) => e._tag === "PropsChanged")).toBe(true)
      expect(activitySince(afterDeltaLog, sinceDelta, sidebarPath)).toHaveLength(0)
      expect(activitySince(afterDeltaLog, sinceDelta, worktreeViewPath)).toHaveLength(0)
      expect(activitySince(afterDeltaLog, sinceDelta, terminalPath)).toHaveLength(0)
      expect(activitySince(afterDeltaLog, sinceDelta, composerPath)).toHaveLength(0)
      expect(activitySince(afterDeltaLog, sinceDelta, item1Path)).toHaveLength(0)

      // Part B: resize terminal drawer via AppMessage.ResizedTerminalDrawer
      const sinceResize = afterDeltaLog.length
      play.root.send(AppMessage.ResizedTerminalDrawer({ height: 360 }))
      yield* play.expect(HtmlLocator.role("button", { name: "Hide terminal" })).toExist()

      const afterResizeLog = play.root.log()
      expect(activitySince(afterResizeLog, sinceResize, terminalPath).some((e) => e._tag === "PropsChanged")).toBe(true)
      expect(activitySince(afterResizeLog, sinceResize, sidebarPath)).toHaveLength(0)
      expect(activitySince(afterResizeLog, sinceResize, worktreeViewPath)).toHaveLength(0)
      expect(activitySince(afterResizeLog, sinceResize, threadPanelPath)).toHaveLength(0)
    }).pipe(Effect.scoped, Effect.provide(appTestLayer))
  }).pipe(Effect.runPromise)
})

test("SettingsPanel and NewThreadPanel: typing in parent input isolates AgentsSection and NewThreadConfigRow", async () => {
  const settingsLayer = Layer.mergeAll(
    updateSettingsLayer,
    providerModelsLayer(sampleProviderCatalog),
    refreshProviderModelsLayer(sampleProviderCatalog),
  ).pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(SettingsPanelNoDeps, {
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
      modelsError: null,
    })
    yield* play.expect(HtmlLocator.label("Worktree folder")).toExist()

    const initialLog = play.root.log()
    const agentsSectionPath = mountedPath(initialLog, "AgentsSection")
    const since = initialLog.length

    yield* play.type(HtmlLocator.label("Worktree folder"), "/tmp/worktrees")

    const afterLog = play.root.log()
    expect(activitySince(afterLog, since, agentsSectionPath)).toHaveLength(0)
  }).pipe(Effect.scoped, Effect.provide(settingsLayer), Effect.runPromise)

  const newThreadLayer = startThreadLayer.pipe(Layer.provideMerge(TestHost.layer()))

  await Effect.gen(function*() {
    const play = yield* HtmlPlay.make(NewThreadPanelNoDeps, {
      cwd: FIXTURE_CWD,
      title: "ade · main",
      connected: true,
      agentsSettings: defaultSettings.agents,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
    })
    yield* play.expect(HtmlLocator.role("textbox", { name: "Message" })).toExist()

    const initialLog = play.root.log()
    const configRowPath = mountedPath(initialLog, "NewThreadConfigRow")
    const since = initialLog.length

    yield* play.type(HtmlLocator.role("textbox", { name: "Message" }), "Draft message")

    const afterLog = play.root.log()
    expect(activitySince(afterLog, since, configRowPath)).toHaveLength(0)
  }).pipe(Effect.scoped, Effect.provide(newThreadLayer), Effect.runPromise)
})
