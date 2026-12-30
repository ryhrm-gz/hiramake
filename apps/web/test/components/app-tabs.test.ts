import { expect, test } from "bun:test";
import { defaultSettings, ProviderKinds } from "@hiramake/protocol";
import { Effect, Layer, Ref } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { type ComposerDraft, type ComposerState, PaneAction, SidebarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { autoTabId } from "../../src/components/app/lib/panes";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import { ShowComposer, ShowPane, ShowSidebar } from "../../src/components/app/lib/windowParts";
import { ThreadHistory, ThreadHistoryEvents } from "../../src/components/app/ThreadHistory";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { CommandError, ConfirmDeleteThread, DeleteThread } from "../../src/services/Commands";
import { workbenchConnection } from "../../src/fixtures/connection";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import { makePane, makePanes, newThreadTab, threadTab } from "../../src/fixtures/panes";
import {
  makeRepository,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
  claudeProps,
} from "../../src/fixtures/workspace";
import { NewThreadPanel, NewThreadPanelEvents } from "../../src/components/thread/NewThreadPanel";
import { ProviderModels } from "../../src/services/ProviderQueries";
import { loadOpenTabs, SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { ShownWorktree } from "../../src/services/ShownWorktree";
import { noOpenTabs, type OpenTabs } from "../../src/state/OpenTabs";
import { emptyDraft } from "../../src/components/thread/lib/composerDraft";
import { act, typed } from "../composer";
import { withSaved } from "../globals";
import { unusedGitLayers, unusedRepositoryLayers, unusedTerminalLayers } from "./lib/layers";
import { childProps, paneKey, paneState, pickTool, shownPaneIds, tabKeys, worktreeChildren } from "./lib/scene";

/** What is saved of one pane with `tabs`. */
const saved = (path: string, pane: ReturnType<typeof makePane>, counters: Partial<OpenTabs> = {}): OpenTabs => ({
  ...noOpenTabs,
  panes: { [path]: makePanes(pane) },
  ...counters,
});

/** The history gets a pane of its own, right of the worktree's first, so that it stays in sight. */
const historyBeside = (path: string) =>
  [pickTool("history"), PaneAction.DroppedTab({ key: "history", side: "right" })].map(
    (action) => [PaneViewNoDeps, paneKey(path), action] as const,
  );

test("App deletes a thread from the history once confirmed, closing its tab first", () => {
  const cwd = "/Users/me/hiramake";
  const running = makeThread({ threadId: "t-run", cwd, createdSeq: 3, title: "Running task", status: "running" });
  const other = makeThread({ threadId: "t-other", cwd, createdSeq: 2, title: "Other task" });
  const workspace = makeWorkspace({
    lastSeq: 3,
    repositories: new Map([[cwd, makeRepository(cwd)]]),
    threads: new Map([
      [running.threadId, running],
      [other.threadId, other],
    ]),
  });
  const history = `history:${cwd}`;
  const auto = autoTabId(cwd);
  const clickedDelete = (threadId: string) => ThreadHistoryEvents.ClickedDelete({ threadId });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    for (const emit of historyBeside(cwd)) s.childEmit(...emit).resolve(SaveOpenTabs, Component.noop);
    expect(tabKeys(s, cwd, "pane-1")).toEqual(["history"]);
    s.childEmit(ThreadHistory, history, ThreadHistoryEvents.OpenedThread({ threadId: "t-other" }))
      .resolve(SaveOpenTabs, Component.noop)
      .childEmit(ThreadHistory, history, ThreadHistoryEvents.OpenedThread({ threadId: "t-run" }))
      .resolve(SaveOpenTabs, Component.noop);

    // Nothing happens until it is confirmed
    s.childEmit(ThreadHistory, history, clickedDelete("t-run")).expectExact(ConfirmDeleteThread);
    expect(s.pending[0]?.command.args).toEqual({ title: "Running task", running: true });
    expect(childProps(s, ThreadHistory).canDelete).toBe(false);
    s.resolve(ConfirmDeleteThread, false).expectNone();
    expect(paneState(s, cwd).activeKey).toBe("t-run");

    s.childEmit(ThreadHistory, history, clickedDelete("t-run"))
      .resolve(ConfirmDeleteThread, true)
      .resolve(SaveOpenTabs, Component.noop)
      .expectExact(DeleteThread);
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t-run" });
    expect(paneState(s, cwd)).toMatchObject({ activeKey: "t-other", tabs: [{ key: auto }, { key: "t-other" }] });
    s.resolve(DeleteThread, Component.noop);

    // The composer is shown again, and a failure is told
    s.childEmit(ThreadHistory, history, clickedDelete("t-other"))
      .resolve(ConfirmDeleteThread, true)
      .resolve(SaveOpenTabs, Component.noop)
      .fail(DeleteThread, new CommandError({ message: "offline" }));
    expect(paneState(s, cwd)).toMatchObject({ activeKey: auto, tabs: [{ key: auto }] });
    expect(childProps(s, SidebarNoDeps).error).toBe("Could not delete thread: offline");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens past threads from the worktree history as tabs, adds and closes tabs, and swaps a started composer for its thread", () => {
  const rootThread = makeThread({ threadId: "t-root", cwd: "/Users/me/hiramake", createdSeq: 3, title: "Root work" });
  const old = makeThread({
    threadId: "t-old",
    repositoryId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/feat",
    cwd: "/Users/me/wt/feat",
    createdSeq: 4,
    title: "Earlier task",
  });
  const recent = makeThread({
    threadId: "t-recent",
    repositoryId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/feat",
    cwd: "/Users/me/wt/feat",
    createdSeq: 5,
    provider: "antigravity",
    title: "Latest task",
  });
  const workspace = makeWorkspace({
    lastSeq: 5,
    repositories: new Map([["/Users/me/hiramake", makeRepository("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    threads: new Map([
      [rootThread.threadId, rootThread],
      [old.threadId, old],
      [recent.threadId, recent],
    ]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const feat = "/Users/me/wt/feat";
    const root = "/Users/me/hiramake";
    const auto = autoTabId(feat);
    const inPane = (action: PaneAction, pane = "pane-0") =>
      s.childEmit(PaneViewNoDeps, paneKey(feat, pane), action).resolve(SaveOpenTabs, Component.noop);

    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/wt/feat");
    expect(paneState(s, feat)).toMatchObject({ activeKey: "auto:/Users/me/wt/feat", alone: true });

    for (const emit of historyBeside(feat)) s.childEmit(...emit).resolve(SaveOpenTabs, Component.noop);
    expect(paneState(s, feat)).toMatchObject({ focused: false, alone: false });
    expect(childProps(s, ThreadHistory)).toMatchObject({
      items: [
        { threadId: "t-recent", title: "Latest task" },
        { threadId: "t-old", title: "Earlier task" },
      ],
      shownThreadId: null,
    });

    // A thread opens after the composer, where the user was last in one, and not beside the history
    s.childEmit(
      ThreadHistory,
      "history:/Users/me/wt/feat",
      ThreadHistoryEvents.OpenedThread({ threadId: "t-old" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, ThreadHistory).shownThreadId).toBe("t-old");
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: auto }, { key: "t-old", title: "Earlier task" }],
      focused: true,
    });
    inPane(PaneAction.ClosedTab({ key: auto }));

    s.childEmit(
      ThreadHistory,
      "history:/Users/me/wt/feat",
      ThreadHistoryEvents.OpenedThread({ threadId: "t-recent" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    });

    // Re-opening an open thread just activates its tab
    s.childEmit(
      ThreadHistory,
      "history:/Users/me/wt/feat",
      ThreadHistoryEvents.OpenedThread({ threadId: "t-old" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    });

    // A new tab is a composer; when it starts a thread the tab becomes that thread
    inPane(PaneAction.ClickedNewThread()).expectBound({
      panels: ["t-old", "t-recent"],
      newThreads: ["new-1"],
      ...worktreeChildren(feat),
    });
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "new-1",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "new-1", title: "New Thread" }],
    });

    s.childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.Started({ threadId: "t-new", draftLeft: false })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "t-new", title: "Starting…" }],
    });

    // A dragged tab moves, and the active one stays active
    inPane(PaneAction.MovedTab({ key: "t-old", to: 2 }));
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-recent" }, { key: "t-new" }, { key: "t-old" }],
    });
    inPane(PaneAction.MovedTab({ key: "t-old", to: 0 }));
    expect(tabKeys(s, feat)).toEqual(["t-old", "t-recent", "t-new"]);

    // Closing the active tab moves to its neighbour
    inPane(PaneAction.ClosedTab({ key: "t-new" }));
    expect(paneState(s, feat)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    });

    // Each worktree keeps its own tabs
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: "/Users/me/hiramake" }));
    expect(paneState(s, root)).toMatchObject({
      activeKey: "auto:/Users/me/hiramake",
      tabs: [{ key: "auto:/Users/me/hiramake", title: "New Thread" }],
      alone: true,
    });
    s.childEmit(PaneViewNoDeps, paneKey(root), pickTool("history")).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, ThreadHistory).items).toMatchObject([{ threadId: "t-root", title: "Root work" }]);
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: "/Users/me/wt/feat" }));
    expect(tabKeys(s, feat)).toEqual(["t-old", "t-recent"]);
    expect(tabKeys(s, feat, "pane-1")).toEqual(["history"]);

    // A pane goes with its last tab, and closing the worktree's last one leaves a fresh composer
    inPane(PaneAction.ClosedTab({ key: "t-old" }));
    inPane(PaneAction.ClosedTab({ key: "t-recent" }));
    expect(shownPaneIds(s)).toEqual(["pane-1"]);
    inPane(PaneAction.ClosedTab({ key: "history" }), "pane-1");
    expect(paneState(s, feat, "pane-1")).toMatchObject({
      activeKey: "new-2",
      tabs: [{ key: "new-2", title: "New Thread" }],
      alone: true,
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens the threads to see in a worktree that has no tabs yet, as when an agent started them", () => {
  const cwd = "/Users/me/hiramake";
  const inFeat = (threadId: string, more: Partial<Parameters<typeof makeThread>[0]>) =>
    makeThread({ threadId, repositoryId: cwd, worktreeId: "/Users/me/wt/feat", cwd: "/Users/me/wt/feat", ...more });
  const threads = [
    makeThread({ threadId: "t-main", cwd, createdSeq: 1 }),
    inFeat("t-seen", { createdSeq: 2 }),
    inFeat("t-unread", { createdSeq: 3, unread: true }),
    inFeat("t-running", { createdSeq: 4, status: "running" }),
  ];
  const workspace = makeWorkspace({
    lastSeq: 4,
    repositories: new Map([[cwd, makeRepository(cwd)]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", cwd, "feat")]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const keys = (path: string) => tabKeys(s, path);
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      // One with nothing to see has its composer.
      .childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: cwd }))
      .expectNone();
    expect(keys(cwd)).toEqual([`auto:${cwd}`]);

    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: "/Users/me/wt/feat" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    // Its composer stays, as it can have a draft.
    expect(keys("/Users/me/wt/feat").toSorted()).toEqual(["auto:/Users/me/wt/feat", "t-running", "t-unread"]);
    expect(paneState(s, "/Users/me/wt/feat").activeKey).toStartWith("t-");

    // It is done once, so what the user closes or picks there stays as it is.
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: cwd }))
      .childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: "/Users/me/wt/feat" }))
      .expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens the tabs that were open when it last ran, in their order, and saves them as they move", () => {
  const path = "/Users/me/hiramake";
  const threads = ["t1", "t2"].map((threadId, i) =>
    makeThread({ threadId, cwd: path, createdSeq: i + 2, title: threadId }),
  );
  const workspace = makeWorkspace({
    lastSeq: 3,
    repositories: new Map([[path, makeRepository(path)]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  });
  const [t1, t2, composer] = [threadTab("t1"), threadTab("t2"), newThreadTab("new-3")];

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: saved(path, makePane("pane-0", [t2, composer, t1], "t1"), { nextTabId: 4 }),
    });
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(paneState(s, path)).toMatchObject({
      activeKey: "t1",
      tabs: [{ key: "t2" }, { key: "new-3" }, { key: "t1" }],
    });

    s.childEmit(PaneViewNoDeps, paneKey(path), PaneAction.MovedTab({ key: "t1", to: 0 })).expectExact(SaveOpenTabs);
    expect(s.pending[0]?.command.args).toEqual({
      openTabs: saved(path, makePane("pane-0", [t1, t2, composer], "t1"), { nextTabId: 4 }),
    });

    // A new composer doesn't take the id of a saved one
    s.resolve(SaveOpenTabs, Component.noop)
      .childEmit(PaneViewNoDeps, paneKey(path), PaneAction.ClickedNewThread())
      .resolve(SaveOpenTabs, Component.noop);
    expect(tabKeys(s, path)).toEqual(["t1", "t2", "new-3", "new-4"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App closes the kept tabs of threads that are gone, but not of one that is being started", () => {
  const path = "/Users/me/hiramake";
  const gone = "/Users/me/again";
  const workspace = makeWorkspace({
    lastSeq: 2,
    repositories: new Map([path, gone].map((cwd) => [cwd, makeRepository(cwd)])),
    threads: new Map([["t1", makeThread({ threadId: "t1", repositoryId: path, cwd: path, title: "t1" })]]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: {
        ...noOpenTabs,
        panes: {
          [path]: makePanes(makePane("pane-0", [threadTab("t1"), threadTab("lost-1")], "lost-1")),
          [gone]: makePanes(makePane("pane-0", [threadTab("lost-2")])),
        },
      },
    });
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .subscription("workspace-loaded", AppMessage.LoadedWorkspace())
      .expectExact(SaveOpenTabs);
    expect(s.pending[0]?.command.args).toEqual({ openTabs: saved(path, makePane("pane-0", [threadTab("t1")])) });
    s.resolve(SaveOpenTabs, Component.noop);

    // The repository that was added again opens to a composer.
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: gone }));
    expect(paneState(s, gone)).toMatchObject({ tabs: [{ title: "New Thread" }] });

    // The server's event of a thread started there comes after its answer.
    s.childEmit(
      NewThreadPanel,
      autoTabId(gone),
      NewThreadPanelEvents.Started({ threadId: "t-new", draftLeft: false }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(paneState(s, gone)).toMatchObject({ tabs: [{ key: "t-new", title: "Starting…" }] });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App replaces the shown thread with a composer in its tab's place, and keeps a composer as it is", () => {
  const path = "/Users/me/hiramake";
  const threads = ["t1", "t2"].map((threadId, i) =>
    makeThread({ threadId, cwd: path, createdSeq: i + 2, title: threadId }),
  );
  const workspace = makeWorkspace({
    lastSeq: 3,
    repositories: new Map([[path, makeRepository(path)]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: saved(path, makePane("pane-0", [threadTab("t1"), threadTab("t2")])),
    });
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });

    s.childEmit(PaneViewNoDeps, paneKey(path), PaneAction.ClickedReplaceThread()).expectExact(SaveOpenTabs);
    expect(s.pending[0]?.command.args).toEqual({
      openTabs: saved(path, makePane("pane-0", [newThreadTab("new-1"), threadTab("t2")]), { nextTabId: 2 }),
    });
    s.resolve(SaveOpenTabs, Component.noop);

    s.childEmit(PaneViewNoDeps, paneKey(path), PaneAction.ClickedReplaceThread()).expectNone();
    expect(paneState(s, path).activeKey).toBe("new-1");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("loadOpenTabs starts without tabs when none are saved or they don't parse", () => {
  const openTabs = saved("/repo", makePane("pane-0", [threadTab("t1")]), { nextTabId: 2 });
  expect(withSaved(JSON.stringify(openTabs), loadOpenTabs)).toEqual(openTabs);
  expect(withSaved(null, loadOpenTabs)).toEqual(noOpenTabs);
  expect(withSaved("{", loadOpenTabs)).toEqual(noOpenTabs);
  expect(withSaved(JSON.stringify({ panes: [] }), loadOpenTabs)).toEqual(noOpenTabs);
});

test("App lists threads kept from deleted worktrees in the repository folder's history, read-only", () => {
  const kept = makeThread({
    threadId: "t-kept",
    repositoryId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/old",
    cwd: "/Users/me/wt/old",
    createdSeq: 3,
    title: "Kept task",
  });
  const workspace = makeWorkspace({
    lastSeq: 4,
    repositories: new Map([["/Users/me/hiramake", makeRepository("/Users/me/hiramake")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/hiramake", "old"), removed: true }],
    ]),
    threads: new Map([[kept.threadId, kept]]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const root = "/Users/me/hiramake";
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake",
      repositories: [{ worktrees: [{ path: "/Users/me/hiramake", label: "main" }] }],
    });
    s.childEmit(PaneViewNoDeps, paneKey(root), pickTool("history")).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, ThreadHistory).items).toMatchObject([
      { threadId: "t-kept", title: "Kept task", removedBranch: "old" },
    ]);

    s.childEmit(ThreadHistory, "history:/Users/me/hiramake", ThreadHistoryEvents.OpenedThread({ threadId: "t-kept" }))
      .resolve(SaveOpenTabs, Component.noop)
      .expectBound({
        ...worktreeChildren(root),
        newThreads: [autoTabId(root)],
        panels: [
          {
            key: "t-kept",
            props: {
              thread: kept,
              branch: null,
              branchNaming: false,
              homeDir: null,
              connected: true,
              archived: true,
              agentSettings: defaultSettings.agents.claude,
              providerCatalog: sampleProviderCatalog[0]!,
              modelsLoading: false,
              mentionable: claudeProps.mentionable,
              threads: [{ threadId: "t-kept", title: "Kept task", provider: "claude" }],
              terminals: [],
              delegates: [],
              project: null,
            },
          },
        ],
      });
    // It comes in front of the history
    expect(paneState(s, root)).toMatchObject({
      activeKey: "t-kept",
      tabs: [{ key: autoTabId(root) }, { key: "history", title: "History" }, { key: "t-kept", title: "Kept task" }],
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps each worktree's tabs and drafts across worktree switches via bound children", async () => {
  const fakeWorkspace = makeWorkspace({
    lastSeq: 5,
    repositories: new Map([
      ["/tmp/repo-one", makeRepository("/tmp/repo-one", { addedSeq: 1 })],
      ["/tmp/repo-two", makeRepository("/tmp/repo-two", { addedSeq: 2, branch: "trunk" })],
    ]),
    worktrees: new Map([
      [
        "/tmp/wt/repo-one/feat",
        makeWorktree("/tmp/wt/repo-one/feat", "/tmp/repo-one", "feat/login", { createdSeq: 3 }),
      ],
    ]),
    threads: new Map([
      [
        "t1",
        makeThread({
          threadId: "t1",
          repositoryId: "/tmp/repo-one",
          worktreeId: "/tmp/wt/repo-one/feat",
          cwd: "/tmp/wt/repo-one/feat",
          createdSeq: 4,
          title: "Work on feat",
        }),
      ],
      ["t2", makeThread({ threadId: "t2", cwd: "/tmp/repo-two", createdSeq: 5, title: "Work on repo-two" })],
    ]),
  });

  // Whose git status is read first.
  const shownWorktree = Ref.makeUnsafe<string | null>(null);
  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.never),
        unusedRepositoryLayers,
        unusedGitLayers,
        Layer.succeed(ShownWorktree, shownWorktree),
        unusedTerminalLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    workbenchConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  const quiet = {
    naming: false,
    tool: null,
    file: null,
    provider: null,
    running: false,
    approvals: 0,
    unread: false,
    failed: false,
  };
  const threadShown = ShowPane({
    id: "pane-0",
    state: {
      path: "/tmp/wt/repo-one/feat",
      project: false,
      activeKey: "t1",
      tabs: [
        { ...quiet, key: autoTabId("/tmp/wt/repo-one/feat"), title: "New Thread" },
        { ...quiet, key: "history", title: "History", tool: "history" },
        { ...quiet, key: "t1", title: "Work on feat", provider: "claude" },
      ],
      focused: true,
      top: true,
      alone: true,
    },
  });

  const newThread = (cwd: string, draft: ComposerDraft): ComposerState => ({
    variant: "start",
    role: null,
    cwd,
    provider: "claude",
    draft,
    model: "",
    agents: ProviderKinds.map((provider) => ({
      provider,
      models: [{ value: "", label: "Loading…", resolved: null }],
    })),
    mentionable: [],
    threads: [],
    terminals: [],
    effort: null,
    modelFixed: false,
    context: null,
    usageLines: [],
    connected: true,
    sending: false,
    turnStartedAt: null,
    interrupting: false,
  });
  const drafted = (text: string): ComposerDraft => ({ ...emptyDraft, text, edit: 1 });

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppTest, {});
    // repo-two has the most recent thread, so its folder opens first, on a new-thread composer
    yield* play.expect(Locator.attr("title", /repo-two$/)).toExist();
    expect(Ref.getUnsafe(shownWorktree)).toBe("/tmp/repo-two");
    const second = autoTabId("/tmp/repo-two");
    yield* act(second, typed("Composer draft in repo-two"));

    // Open the feat worktree's thread from its history and type a draft into it
    yield* play.mounted(ShowSidebar, SidebarAction.SelectedWorktree({ path: "/tmp/wt/repo-one/feat" }));
    const first = autoTabId("/tmp/wt/repo-one/feat");
    yield* play.expectMount(ShowComposer({ id: first, state: newThread("/tmp/wt/repo-one/feat", emptyDraft) }));
    expect(Ref.getUnsafe(shownWorktree)).toBe("/tmp/wt/repo-one/feat");
    yield* play.mounted(ShowPane, pickTool("history"));
    yield* play.click(HtmlLocator.role("button", { name: /^Claude.*Work on feat/ }));
    yield* play.expectMount(threadShown);
    yield* act("t1", typed("Reply draft in feat"));

    // Back to repo-two: its composer draft is intact
    yield* play.mounted(ShowSidebar, SidebarAction.SelectedWorktree({ path: "/tmp/repo-two" }));
    yield* play.expectMount(
      ShowComposer({ id: second, state: newThread("/tmp/repo-two", drafted("Composer draft in repo-two")) }),
    );

    // And feat still has its thread tab and reply draft
    yield* play.mounted(ShowSidebar, SidebarAction.SelectedWorktree({ path: "/tmp/wt/repo-one/feat" }));
    yield* play.expectMount(threadShown);
    yield* play.expectMount(
      ShowComposer({
        id: "t1",
        state: {
          ...newThread("/tmp/wt/repo-one/feat", drafted("Reply draft in feat")),
          variant: "reply",
          model: "claude-sonnet-4-5",
          agents: [
            {
              provider: "claude",
              models: [{ value: "claude-sonnet-4-5", label: "claude-sonnet-4-5", resolved: null }],
            },
          ],
          modelFixed: true,
        },
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
