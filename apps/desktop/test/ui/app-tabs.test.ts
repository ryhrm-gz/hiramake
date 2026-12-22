import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { AppNoDeps } from "../../src/renderer/components/app/App";
import { ThreadHistory, ThreadHistoryEvents } from "../../src/renderer/components/app/ThreadHistory";
import { SidebarEvents, SidebarNoDeps } from "../../src/renderer/components/app/Sidebar";
import { WorktreeViewEvents, WorktreeViewNoDeps } from "../../src/renderer/components/app/WorktreeView";
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RunWorktreeSetup,
} from "../../src/renderer/services/Commands";
import { DesktopBridge } from "../../src/renderer/services/DesktopBridge";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/renderer/fixtures/live";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import { NewThreadPanel, NewThreadPanelEvents } from "../../src/renderer/components/thread/NewThreadPanel";
import { ProviderModels } from "../../src/renderer/services/ProviderQueries";
import { EditPrompt } from "../../src/renderer/components/thread/lib/PromptEditor";
import { SaveLayout } from "../../src/renderer/services/LayoutStore";
import { loadOpenTabs, SaveOpenTabs } from "../../src/renderer/services/OpenTabsStore";
import { noOpenTabs, type OpenTabs } from "../../src/renderer/state/OpenTabs";
import { shownPrompt, typedPrompt } from "../prompt-editor";
import { makeProject, makeThread, makeWorkspace, makeWorktree } from "./lib/builders";
import { unusedGitLayers, unusedTerminalLayers } from "./lib/layers";
import { childProps, railButton, sidePanelChildren } from "./lib/scene";

test("App deletes a thread from the history once confirmed, closing its tab first", () => {
  const cwd = "/Users/me/hiramake";
  const running = makeThread({ threadId: "t-run", cwd, createdSeq: 3, title: "Running task", status: "running" });
  const other = makeThread({ threadId: "t-other", cwd, createdSeq: 2, title: "Other task" });
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([[cwd, makeProject(cwd)]]),
    threads: new Map([
      [running.threadId, running],
      [other.threadId, other],
    ]),
  });
  const history = `history:${cwd}`;
  const view = `worktree:${cwd}`;
  const clickedDelete = (threadId: string) => ThreadHistoryEvents.ClickedDelete({ threadId });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace)
      .loaded("providerModels", { providers: sampleProviderCatalog })
      .click(railButton("履歴"))
      .resolve(SaveLayout, Component.noop)
      .childEmit(ThreadHistory, history, ThreadHistoryEvents.OpenedThread({ threadId: "t-other" }))
      .resolve(SaveOpenTabs, Component.noop)
      .childEmit(ThreadHistory, history, ThreadHistoryEvents.OpenedThread({ threadId: "t-run" }))
      .resolve(SaveOpenTabs, Component.noop);

    // Nothing happens until it is confirmed
    s.childEmit(ThreadHistory, history, clickedDelete("t-run")).expectExact(ConfirmDeleteThread);
    expect(s.pending[0]?.command.args).toEqual({ title: "Running task", running: true });
    expect(childProps(s, ThreadHistory).canDelete).toBe(false);
    s.resolve(ConfirmDeleteThread, false).expectNone();
    expect(childProps(s, WorktreeViewNoDeps, view).activeKey).toBe("t-run");

    s.childEmit(ThreadHistory, history, clickedDelete("t-run"))
      .resolve(ConfirmDeleteThread, true)
      .resolve(SaveOpenTabs, Component.noop)
      .expectExact(DeleteThread);
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t-run" });
    expect(childProps(s, WorktreeViewNoDeps, view)).toMatchObject({ activeKey: "t-other", tabs: [{ key: "t-other" }] });
    s.resolve(DeleteThread, Component.noop);

    // The last tab leaves a composer, and a failure is told
    s.childEmit(ThreadHistory, history, clickedDelete("t-other"))
      .resolve(ConfirmDeleteThread, true)
      .resolve(SaveOpenTabs, Component.noop)
      .fail(DeleteThread, new CommandError({ message: "offline" }));
    expect(childProps(s, WorktreeViewNoDeps, view).activeKey).toBe(`auto:${cwd}`);
    expect(childProps(s, SidebarNoDeps).error).toBe("スレッドを削除できませんでした: offline");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens past threads from the worktree history as tabs, adds and closes tabs, and swaps a started composer for its thread", () => {
  const rootThread = makeThread({ threadId: "t-root", cwd: "/Users/me/hiramake", createdSeq: 3, title: "Root work" });
  const old = makeThread({
    threadId: "t-old",
    projectId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/feat",
    cwd: "/Users/me/wt/feat",
    createdSeq: 4,
    title: "Earlier task",
  });
  const recent = makeThread({
    threadId: "t-recent",
    projectId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/feat",
    cwd: "/Users/me/wt/feat",
    createdSeq: 5,
    provider: "antigravity",
    title: "Latest task",
  });
  const workspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([["/Users/me/wt/feat", makeWorktree("/Users/me/wt/feat", "/Users/me/hiramake", "feat/login")]]),
    threads: new Map([
      [rootThread.threadId, rootThread],
      [old.threadId, old],
      [recent.threadId, recent],
    ]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const featView = "worktree:/Users/me/wt/feat";
    const rootView = "worktree:/Users/me/hiramake";

    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/wt/feat");
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "auto:/Users/me/wt/feat",
    });

    s.click(railButton("履歴")).resolve(SaveLayout, Component.noop);
    expect(childProps(s, ThreadHistory)).toMatchObject({
      items: [
        { threadId: "t-recent", title: "Latest task" },
        { threadId: "t-old", title: "Earlier task" },
      ],
      shownThreadId: null,
    });

    // Opening a thread replaces the untouched starting composer
    s.childEmit(
      ThreadHistory,
      "history:/Users/me/wt/feat",
      ThreadHistoryEvents.OpenedThread({ threadId: "t-old" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, ThreadHistory).shownThreadId).toBe("t-old");
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: "t-old", title: "Earlier task" }],
    });

    s.childEmit(
      ThreadHistory,
      "history:/Users/me/wt/feat",
      ThreadHistoryEvents.OpenedThread({ threadId: "t-recent" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    });

    // Re-opening an open thread just activates its tab
    s.childEmit(
      ThreadHistory,
      "history:/Users/me/wt/feat",
      ThreadHistoryEvents.OpenedThread({ threadId: "t-old" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-old",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    });

    // A new tab is a composer; when it starts a thread the tab becomes that thread
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClickedNewTab())
      .resolve(SaveOpenTabs, Component.noop)
      .expectBound({ panels: ["t-old", "t-recent"], newThreads: ["new-1"], ...sidePanelChildren("/Users/me/wt/feat") });
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "new-1",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "new-1", title: "新しいスレッド" }],
    });

    s.childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.Started({ threadId: "t-new" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-old" }, { key: "t-recent" }, { key: "t-new", title: "開始中…" }],
    });

    // A dragged tab moves, and the active one stays active
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.MovedTab({ key: "t-old", to: 2 })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-new",
      tabs: [{ key: "t-recent" }, { key: "t-new" }, { key: "t-old" }],
    });
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.MovedTab({ key: "t-old", to: 0 })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(childProps(s, WorktreeViewNoDeps, featView).tabs.map((tab) => tab.key)).toEqual([
      "t-old",
      "t-recent",
      "t-new",
    ]);

    // Closing the active tab moves to its neighbour
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-new" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "t-recent",
      tabs: [{ key: "t-old" }, { key: "t-recent" }],
    });

    // Each worktree keeps its own tabs
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/hiramake" }));
    expect(childProps(s, WorktreeViewNoDeps, rootView)).toMatchObject({
      activeKey: "auto:/Users/me/hiramake",
      tabs: [{ key: "auto:/Users/me/hiramake", title: "新しいスレッド" }],
    });
    expect(childProps(s, ThreadHistory).items).toMatchObject([{ threadId: "t-root", title: "Root work" }]);
    s.childEmit(SidebarNoDeps, SidebarEvents.SelectedWorktree({ path: "/Users/me/wt/feat" }));
    expect(childProps(s, WorktreeViewNoDeps, featView).tabs).toHaveLength(2);

    // Closing the last tab leaves a fresh composer
    s.childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-old" }))
      .resolve(SaveOpenTabs, Component.noop)
      .childEmit(WorktreeViewNoDeps, featView, WorktreeViewEvents.ClosedTab({ key: "t-recent" }))
      .resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, WorktreeViewNoDeps, featView)).toMatchObject({
      activeKey: "new-2",
      tabs: [{ key: "new-2", title: "新しいスレッド" }],
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens the tabs that were open when it last ran, in their order, and saves them as they move", () => {
  const path = "/Users/me/hiramake";
  const threads = ["t1", "t2"].map((threadId, i) =>
    makeThread({ threadId, cwd: path, createdSeq: i + 2, title: threadId }),
  );
  const workspace = makeWorkspace({
    lastSeq: 3,
    projects: new Map([[path, makeProject(path)]]),
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  });
  const t1 = { _tag: "Thread", threadId: "t1" } as const;
  const t2 = { _tag: "Thread", threadId: "t2" } as const;
  const composer = { _tag: "NewThread", id: "new-3" } as const;
  const view = `worktree:${path}`;

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: { tabs: { [path]: { items: [t2, composer, t1], active: "t1" } }, nextTabId: 4 },
    });
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, WorktreeViewNoDeps, view)).toMatchObject({
      activeKey: "t1",
      tabs: [{ key: "t2" }, { key: "new-3" }, { key: "t1" }],
    });

    s.childEmit(WorktreeViewNoDeps, view, WorktreeViewEvents.MovedTab({ key: "t1", to: 0 })).expectExact(SaveOpenTabs);
    expect(s.pending[0]?.command.args).toEqual({
      openTabs: { tabs: { [path]: { items: [t1, t2, composer], active: "t1" } }, nextTabId: 4 },
    });

    // A new composer doesn't take the id of a saved one
    s.resolve(SaveOpenTabs, Component.noop)
      .childEmit(WorktreeViewNoDeps, view, WorktreeViewEvents.ClickedNewTab())
      .resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, WorktreeViewNoDeps, view).tabs.map((tab) => tab.key)).toEqual(["t1", "t2", "new-3", "new-4"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

/** Runs `load` with `saved` as what `localStorage` has under every key. */
const withSaved = <A>(saved: string | null, load: () => A): A => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => saved } });
  try {
    return load();
  } finally {
    if (original === undefined) Reflect.deleteProperty(globalThis, "localStorage");
    else Object.defineProperty(globalThis, "localStorage", original);
  }
};

test("loadOpenTabs starts without tabs when none are saved or they don't parse", () => {
  const openTabs: OpenTabs = {
    tabs: { "/repo": { items: [{ _tag: "Thread", threadId: "t1" }], active: "t1" } },
    nextTabId: 2,
  };
  expect(withSaved(JSON.stringify(openTabs), loadOpenTabs)).toEqual(openTabs);
  expect(withSaved(null, loadOpenTabs)).toEqual(noOpenTabs);
  expect(withSaved("{", loadOpenTabs)).toEqual(noOpenTabs);
  expect(withSaved(JSON.stringify({ tabs: [] }), loadOpenTabs)).toEqual(noOpenTabs);
});

test("App lists threads kept from deleted worktrees in the project folder's history, read-only", () => {
  const kept = makeThread({
    threadId: "t-kept",
    projectId: "/Users/me/hiramake",
    worktreeId: "/Users/me/wt/old",
    cwd: "/Users/me/wt/old",
    createdSeq: 3,
    title: "Kept task",
  });
  const workspace = makeWorkspace({
    lastSeq: 4,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    worktrees: new Map([
      ["/Users/me/wt/old", { ...makeWorktree("/Users/me/wt/old", "/Users/me/hiramake", "old"), removed: true }],
    ]),
    threads: new Map([[kept.threadId, kept]]),
    settings: { ...defaultSettings, deleteThreadsWithWorktree: false },
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    const rootView = "worktree:/Users/me/hiramake";
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps)).toMatchObject({
      activePath: "/Users/me/hiramake",
      projects: [{ worktrees: [{ path: "/Users/me/hiramake", label: "main" }] }],
    });
    s.click(railButton("履歴")).resolve(SaveLayout, Component.noop);
    expect(childProps(s, ThreadHistory).items).toMatchObject([
      { threadId: "t-kept", title: "Kept task", removedBranch: "old" },
    ]);

    s.childEmit(ThreadHistory, "history:/Users/me/hiramake", ThreadHistoryEvents.OpenedThread({ threadId: "t-kept" }))
      .resolve(SaveOpenTabs, Component.noop)
      .expectBound({
        ...sidePanelChildren("/Users/me/hiramake"),
        panels: [
          {
            key: "t-kept",
            props: {
              thread: kept,
              branch: null,
              homeDir: null,
              connected: true,
              archived: true,
              sendKey: "mod-enter",
              agentSettings: defaultSettings.agents.claude,
              providerCatalog: sampleProviderCatalog[0]!,
              modelsLoading: false,
            },
          },
        ],
      });
    expect(childProps(s, WorktreeViewNoDeps, rootView)).toMatchObject({
      activeKey: "t-kept",
      tabs: [{ key: "t-kept", title: "Kept task" }],
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps each worktree's tabs and drafts across worktree switches via bound children", async () => {
  const fakeWorkspace = makeWorkspace({
    lastSeq: 5,
    projects: new Map([
      ["/tmp/repo-one", makeProject("/tmp/repo-one", { addedSeq: 1 })],
      ["/tmp/repo-two", makeProject("/tmp/repo-two", { addedSeq: 2, branch: "trunk" })],
    ]),
    worktrees: new Map([
      ["/tmp/wt/repo-one/feat", makeWorktree("/tmp/wt/repo-one/feat", "/tmp/repo-one", "feat/login", 3)],
    ]),
    threads: new Map([
      [
        "t1",
        makeThread({
          threadId: "t1",
          projectId: "/tmp/repo-one",
          worktreeId: "/tmp/wt/repo-one/feat",
          cwd: "/tmp/wt/repo-one/feat",
          createdSeq: 4,
          title: "Work on feat",
        }),
      ],
      ["t2", makeThread({ threadId: "t2", cwd: "/tmp/repo-two", createdSeq: 5, title: "Work on repo-two" })],
    ]),
  });

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 10 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        unusedGitLayers,
        unusedTerminalLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    DesktopBridge.layer({
      serverUrl: "http://127.0.0.1:4100",
      serverToken: "token",
      defaultCwd: "/tmp",
      homeDir: null,
    }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req) => Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })))),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppTest, {});
    // repo-two has the most recent thread, so its folder opens first, on a new-thread composer
    yield* play.expect(HtmlLocator.role("heading", { name: "repo-two · trunk" })).toExist();
    yield* play.mounted(EditPrompt, typedPrompt("Composer draft in repo-two"));

    // Open the feat worktree's thread from its history and type a draft into it
    yield* play.click(HtmlLocator.role("button", { name: /^feat/ }));
    yield* play.expectMount(shownPrompt(""));
    yield* play.click(railButton("履歴"));
    yield* play.click(HtmlLocator.role("button", { name: /^Claude.*Work on feat/ }));
    yield* play.expect(HtmlLocator.role("tab", { name: /Work on feat/ })).toHaveAttribute("aria-selected", "true");
    yield* play.mounted(EditPrompt, typedPrompt("Reply draft in feat"));

    // Back to repo-two: its composer draft is intact
    yield* play.click(HtmlLocator.role("button", { name: /^trunk/ }));
    yield* play.expectMount(shownPrompt("Composer draft in repo-two"));

    // And feat still has its thread tab and reply draft
    yield* play.click(HtmlLocator.role("button", { name: /^feat/ }));
    yield* play.expect(HtmlLocator.role("tab", { name: /Work on feat/ })).toHaveAttribute("aria-selected", "true");
    yield* play.expectMount(shownPrompt("Reply draft in feat"));
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
