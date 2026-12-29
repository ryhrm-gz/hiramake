import { expect, test } from "bun:test";
import { type AppEvent } from "@hiramake/protocol";
import { Effect, Layer, Queue, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { MessageLog } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { nth } from "./components/lib/scene";
import { AppNoDeps } from "../src/components/app/App";
import { AppMessage } from "../src/components/app/lib/AppModel";
import { GitDiffPanelNoDeps } from "../src/components/git/GitDiffPanel";
import { ThreadPanelNoDeps } from "../src/components/thread/ThreadPanel";
import { appCommandsLayer, providerModelsLayer, threadCommandsLayer } from "../src/fixtures/commands";
import { fileQueriesLayer } from "../src/fixtures/files";
import { gitLayer, makeGitStatus, modifiedFile, stagedFile } from "../src/fixtures/git";
import { liveThreadsLayer, liveWorkspaceLayer } from "../src/fixtures/live";
import { makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../src/fixtures/terminal";
import {
  approval,
  assistantMessage,
  at,
  claudeProps,
  FIXTURE_CWD,
  makeRepository,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
  userMessage,
} from "../src/fixtures/workspace";
import { CommandError, CopyText, ShowToast } from "../src/services/Commands";
import { LiveThread } from "../src/state/LiveThread";
import { applyToTimeline, type TimelineItem } from "../src/state/Timeline";
import { act, typed } from "./composer";

/** Locates a Mounted instance path so zero-activity checks cannot pass vacuously. */
const mountedPath = (log: ReadonlyArray<MessageLog.Entry>, componentName: string, key?: string): string => {
  const match = log.find(
    (entry) =>
      entry._tag === "Mounted" &&
      entry.component.definition.name === componentName &&
      (key === undefined || entry.path.endsWith(`[${key}]`)),
  );
  if (match === undefined || match._tag !== "Mounted") {
    throw new Error(`Mounted entry not found for ${componentName}${key === undefined ? "" : `[${key}]`}`);
  }
  return match.path;
};

type ActivityEntry = Extract<MessageLog.Entry, { readonly _tag: "PropsChanged" | "Update" }>;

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
    );

const emptyHttpClientLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }))),
  ),
);

const panelLayer = (timelines: ReturnType<typeof liveThreadsLayer>) =>
  Layer.mergeAll(threadCommandsLayer, timelines, gitLayer({ status: makeGitStatus(FIXTURE_CWD) })).pipe(
    Layer.provideMerge(TestHost.layer()),
  );

/** A thread's timeline that starts with `items`, and which `push` changes by one event. */
const pushedTimeline = (items: ReadonlyArray<TimelineItem>) =>
  Effect.map(Queue.unbounded<ReadonlyArray<TimelineItem>>(), (queue) => ({
    layer: LiveThread.toLayer(() => Stream.concat(Stream.succeed(items), Stream.fromQueue(queue))),
    push: (event: AppEvent) => Queue.offer(queue, applyToTimeline(items, [{ seq: 10, at: at(10), event }])),
  }));

test("ThreadPanel: typing in ThreadComposer isolates ThreadPanel, ThreadTimeline, TimelineItemView, and ApprovalCard", async () => {
  const items = [
    userMessage("Inspect workspace", { id: "seq-1" }),
    assistantMessage("Working on it", { id: "seq-2", turnId: "turn-1", streaming: true }),
  ];
  await Effect.gen(function* () {
    const thread = makeThread({
      status: "running",
      activeTurnId: "turn-1",
      pendingApprovals: [approval("Bash", { command: "ls" }, { requestId: "req-1" })],
    });
    const play = yield* HtmlPlay.make(ThreadPanelNoDeps, { thread, connected: true, ...claudeProps });
    yield* play.expect(Locator.text("Working on it")).toExist();

    const initialLog = play.root.log();
    const panelPath = mountedPath(initialLog, "ThreadPanel");
    const timelinePath = mountedPath(initialLog, "ThreadTimeline");
    const item1Path = mountedPath(initialLog, "TimelineItemView", "seq-1");
    const item2Path = mountedPath(initialLog, "TimelineItemView", "seq-2");
    const composerPath = mountedPath(initialLog, "ThreadComposer", "composer");
    const approvalPath = mountedPath(initialLog, "ApprovalCard", "req-1");
    const since = initialLog.length;

    yield* act("t1", typed("hello"));
    // The host takes it in with its next step.
    yield* play.expect(Locator.text("Working on it")).toExist();

    const afterLog = play.root.log();
    expect(activitySince(afterLog, since, composerPath).some((e) => e._tag === "Update")).toBe(true);
    expect(activitySince(afterLog, since, panelPath)).toHaveLength(0);
    expect(activitySince(afterLog, since, timelinePath)).toHaveLength(0);
    expect(activitySince(afterLog, since, item1Path)).toHaveLength(0);
    expect(activitySince(afterLog, since, item2Path)).toHaveLength(0);
    expect(activitySince(afterLog, since, approvalPath)).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(panelLayer(liveThreadsLayer(() => items))), Effect.runPromise);
});

test("ThreadPanel: a streamed MessageDelta updates only the target TimelineItemView", async () => {
  await Effect.gen(function* () {
    const timeline = yield* pushedTimeline([
      userMessage("Explain", { id: "seq-1" }),
      assistantMessage("Hello", { id: "seq-2", turnId: "turn-1", streaming: true }),
    ]);
    const thread = makeThread({
      status: "running",
      activeTurnId: "turn-1",
      pendingApprovals: [approval("Bash", { command: "ls" }, { requestId: "req-1" })],
    });

    yield* Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ThreadPanelNoDeps, { thread, connected: true, ...claudeProps });
      yield* play.expect(Locator.text("Hello")).toExist();

      const initialLog = play.root.log();
      const panelPath = mountedPath(initialLog, "ThreadPanel");
      const item1Path = mountedPath(initialLog, "TimelineItemView", "seq-1");
      const item2Path = mountedPath(initialLog, "TimelineItemView", "seq-2");
      const composerPath = mountedPath(initialLog, "ThreadComposer", "composer");
      const approvalPath = mountedPath(initialLog, "ApprovalCard", "req-1");
      const since = initialLog.length;

      yield* timeline.push({ _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: " world" });
      yield* Effect.yieldNow;
      yield* play.expect(Locator.text("Hello world")).toExist();

      const afterLog = play.root.log();
      expect(activitySince(afterLog, since, item2Path).some((e) => e._tag === "PropsChanged")).toBe(true);
      expect(activitySince(afterLog, since, panelPath)).toHaveLength(0);
      expect(activitySince(afterLog, since, item1Path)).toHaveLength(0);
      expect(activitySince(afterLog, since, composerPath)).toHaveLength(0);
      expect(activitySince(afterLog, since, approvalPath)).toHaveLength(0);
    }).pipe(Effect.scoped, Effect.provide(panelLayer(timeline.layer)));
  }).pipe(Effect.runPromise);
});

test("ThreadPanel: typing in ApprovalCard[req-1] isolates sibling ApprovalCard[req-2] and ThreadPanel subtrees", async () => {
  const items = [userMessage("Check permissions", { id: "seq-1" })];
  await Effect.gen(function* () {
    const thread = makeThread({
      status: "running",
      activeTurnId: "turn-1",
      pendingApprovals: [
        approval("Bash", { command: "rm -rf tmp" }, { requestId: "req-1" }),
        approval("Write", { path: "a.txt" }, { requestId: "req-2" }),
      ],
    });
    const play = yield* HtmlPlay.make(ThreadPanelNoDeps, { thread, connected: true, ...claudeProps });
    yield* play.click(nth(HtmlLocator.role("button", { name: "Deny with a reason" }), 0));
    const reason = HtmlLocator.role("textbox", { name: "Reason for denying Bash" });
    yield* play.expect(reason).toExist();

    const initialLog = play.root.log();
    const panelPath = mountedPath(initialLog, "ThreadPanel");
    const timelinePath = mountedPath(initialLog, "ThreadTimeline");
    const item1Path = mountedPath(initialLog, "TimelineItemView", "seq-1");
    const composerPath = mountedPath(initialLog, "ThreadComposer", "composer");
    const card1Path = mountedPath(initialLog, "ApprovalCard", "req-1");
    const card2Path = mountedPath(initialLog, "ApprovalCard", "req-2");
    const since = initialLog.length;

    yield* play.type(reason, "Too risky");

    const afterLog = play.root.log();
    expect(activitySince(afterLog, since, card1Path).some((e) => e._tag === "Update")).toBe(true);
    expect(activitySince(afterLog, since, card2Path)).toHaveLength(0);
    expect(activitySince(afterLog, since, panelPath)).toHaveLength(0);
    expect(activitySince(afterLog, since, timelinePath)).toHaveLength(0);
    expect(activitySince(afterLog, since, item1Path)).toHaveLength(0);
    expect(activitySince(afterLog, since, composerPath)).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(panelLayer(liveThreadsLayer(() => items))), Effect.runPromise);
});

test("GitDiffPanel: filter typing and CopyText failure stay isolated between DiffFileList, DiffBodyView, and GitDiffPanel", async () => {
  const wtPath = "/Users/me/wt/feat";
  const status = makeGitStatus(wtPath, {
    branch: "feat",
    files: [stagedFile("src/staged.ts", "modified", 2, 1), modifiedFile("docs/notes.md", 3, 0)],
  });
  const diffTestLayer = Layer.mergeAll(
    gitLayer({ status }),
    // In place of that of `gitLayer`.
    CopyText.toLayer(() => Effect.fail(new CommandError({ message: "Copy failed" }))),
    Layer.provideMerge(ShowToast.layer, Toaster.layer),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(GitDiffPanelNoDeps, {
      path: wtPath,
      connected: true,
      active: true,
      composer: "t1",
      threadId: null,
    });
    yield* play.expect(Locator.testId("diff-lines")).toExist();

    const initialLog = play.root.log();
    const panelPath = mountedPath(initialLog, "GitDiffPanel");
    const fileListPath = mountedPath(initialLog, "DiffFileList", "file-list");
    const diffBodyPath = mountedPath(initialLog, "DiffBodyView");

    const since1 = initialLog.length;
    yield* play.type(HtmlLocator.role("searchbox", { name: "Filter changed files" }), "notes");
    const logAfterFilter = play.root.log();
    expect(activitySince(logAfterFilter, since1, fileListPath).some((e) => e._tag === "Update")).toBe(true);
    expect(activitySince(logAfterFilter, since1, panelPath)).toHaveLength(0);
    expect(activitySince(logAfterFilter, since1, diffBodyPath)).toHaveLength(0);

    const since2 = logAfterFilter.length;
    yield* play.click(HtmlLocator.role("button", { name: "Copy file path" }));
    yield* play.expect(HtmlLocator.role("alert")).toHaveText(/Copy failed/);
    const logAfterCopyFail = play.root.log();
    expect(activitySince(logAfterCopyFail, since2, panelPath).some((e) => e._tag === "Update")).toBe(true);
    expect(activitySince(logAfterCopyFail, since2, fileListPath)).toHaveLength(0);
    expect(activitySince(logAfterCopyFail, since2, diffBodyPath)).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(diffTestLayer), Effect.runPromise);
});

test("App: live MessageDelta stream and ResizedPanes isolate unrelated panels and shells", async () => {
  const repoPath = "/Users/me/hiramake";
  const wtPath = "/Users/me/wt/feat";
  const initialThread = makeThread({
    threadId: "t1",
    repositoryId: repoPath,
    worktreeId: wtPath,
    cwd: wtPath,
    status: "running",
    activeTurnId: "turn-1",
    createdSeq: 2,
  });
  const initialWorkspace = makeWorkspace({
    lastSeq: 2,
    repositories: new Map([[repoPath, makeRepository(repoPath, { addedSeq: 1 })]]),
    worktrees: new Map([[wtPath, makeWorktree(wtPath, repoPath, "feat/login", { createdSeq: 2 })]]),
    threads: new Map([["t1", initialThread]]),
  });

  await Effect.gen(function* () {
    const timeline = yield* pushedTimeline([
      userMessage("Inspect workspace", { id: "seq-1" }),
      assistantMessage("Hello", { id: "seq-2", turnId: "turn-1", streaming: true }),
    ]);
    const appTestLayer = Layer.mergeAll(
      liveWorkspaceLayer(initialWorkspace),
      timeline.layer,
      providerModelsLayer(sampleProviderCatalog),
      gitLayer({ status: makeGitStatus(wtPath) }),
      fileQueriesLayer({ contents: {} }),
      terminalsLayer([makeTerminalInfo("terminal-1", { cwd: wtPath })]),
      terminalSocketLayer(),
      appCommandsLayer({}),
      emptyHttpClientLayer,
    ).pipe(Layer.provideMerge(TestHost.layer()));

    yield* Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AppNoDeps, {});
      yield* play.expect(HtmlLocator.role("region", { name: "New Thread" })).toExist();

      play.root.send(AppMessage.OpenedHistoryThread({ threadId: "t1" }));
      play.root.send(AppMessage.ToggledTerminal());
      yield* play.expect(Locator.text("Hello")).toExist();
      yield* play.expect(HtmlLocator.role("region", { name: "Terminal" })).toExist();

      const settledLog = play.root.log();
      const sidebarPath = mountedPath(settledLog, "Sidebar");
      const threadPanePath = mountedPath(settledLog, "PaneView", `pane-view:${wtPath}:pane-0`);
      const gitButtonPath = mountedPath(settledLog, "GitButton", `git:${wtPath}`);
      const terminalPanePath = mountedPath(settledLog, "PaneView", `pane-view:${wtPath}:pane-1`);
      const edgePath = mountedPath(settledLog, "PaneEdge", "edge::0");
      const terminalPath = mountedPath(settledLog, "TerminalPanel", "terminal-1");
      const threadPanelPath = mountedPath(settledLog, "ThreadPanel", "t1");
      const composerPath = mountedPath(settledLog, "ThreadComposer", "composer");
      const item1Path = mountedPath(settledLog, "TimelineItemView", "seq-1");
      const item2Path = mountedPath(settledLog, "TimelineItemView", "seq-2");

      // Part A: push MessageDelta over the thread's stream
      const sinceDelta = settledLog.length;
      yield* timeline.push({ _tag: "MessageDelta", threadId: "t1", turnId: "turn-1", text: " world" });
      yield* Effect.yieldNow;
      yield* play.expect(Locator.text("Hello world")).toExist();

      const afterDeltaLog = play.root.log();
      expect(activitySince(afterDeltaLog, sinceDelta, item2Path).some((e) => e._tag === "PropsChanged")).toBe(true);
      expect(activitySince(afterDeltaLog, sinceDelta, sidebarPath)).toHaveLength(0);
      expect(activitySince(afterDeltaLog, sinceDelta, threadPanePath)).toHaveLength(0);
      expect(activitySince(afterDeltaLog, sinceDelta, gitButtonPath)).toHaveLength(0);
      expect(activitySince(afterDeltaLog, sinceDelta, terminalPath)).toHaveLength(0);
      expect(activitySince(afterDeltaLog, sinceDelta, threadPanelPath)).toHaveLength(0);
      expect(activitySince(afterDeltaLog, sinceDelta, composerPath)).toHaveLength(0);
      expect(activitySince(afterDeltaLog, sinceDelta, item1Path)).toHaveLength(0);

      // Part B: give the thread's pane room of the terminal's via AppMessage.ResizedPanes
      const sinceResize = afterDeltaLog.length;
      play.root.send(AppMessage.ResizedPanes({ path: [], index: 0, share: 0.7 }));
      yield* play.expect(HtmlLocator.role("region", { name: "Terminal" })).toExist();

      const afterResizeLog = play.root.log();
      expect(activitySince(afterResizeLog, sinceResize, edgePath).some((e) => e._tag === "PropsChanged")).toBe(true);
      expect(activitySince(afterResizeLog, sinceResize, terminalPanePath)).toHaveLength(0);
      expect(activitySince(afterResizeLog, sinceResize, terminalPath)).toHaveLength(0);
      expect(activitySince(afterResizeLog, sinceResize, sidebarPath)).toHaveLength(0);
      expect(activitySince(afterResizeLog, sinceResize, threadPanePath)).toHaveLength(0);
      expect(activitySince(afterResizeLog, sinceResize, threadPanelPath)).toHaveLength(0);
    }).pipe(Effect.scoped, Effect.provide(appTestLayer));
  }).pipe(Effect.runPromise);
});
