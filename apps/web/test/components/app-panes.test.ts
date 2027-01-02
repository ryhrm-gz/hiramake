import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { PaneAction, SidebarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { DragPaneEdge, PaneEdgeDrag } from "../../src/components/app/lib/DragPaneEdge";
import { autoTabId } from "../../src/components/app/lib/panes";
import { PaneEdgeEvents, PaneEdgeNoDeps } from "../../src/components/app/PaneEdge";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { FilePanelNoDeps } from "../../src/components/files/FilePanel";
import { FilesPanelNoDeps } from "../../src/components/files/FilesPanel";
import { FilePanelEvents } from "../../src/components/files/lib/FilePanelModel";
import { FilesPanelEvents } from "../../src/components/files/lib/FilesPanelModel";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { GitDiffPanelEvents } from "../../src/components/git/lib/GitDiffPanelModel";
import { TerminalPanelNoDeps } from "../../src/components/terminal/TerminalPanel";
import { ThreadPanel, ThreadPanelEvents } from "../../src/components/thread/ThreadPanel";
import { makePane, makePanes, makeSplit, threadBesideTools, threadTab, toolTab } from "../../src/fixtures/panes";
import {
  FEAT_WORKTREE,
  FIXTURE_CWD,
  makeRepository,
  makeThread,
  makeWorkspace,
  sampleWorkspace,
} from "../../src/fixtures/workspace";
import { ConfirmRemoveRepository, RemoveRepository, ShowToast } from "../../src/services/Commands";
import { SaveLayout } from "../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { AddPassageComment } from "../../src/services/PassageComments";
import { RefreshPullRequest } from "../../src/services/PullRequestQueries";
import { noOpenTabs, type OpenTabs, type WorktreePanes } from "../../src/state/OpenTabs";
import {
  childProps,
  hasChild,
  loadedModels,
  paneKey,
  paneState,
  pickTool,
  shownPaneIds,
  tabKeys,
  worktreeChildren,
} from "./lib/scene";

const path = "/Users/me/hiramake";
const threads = ["t1", "t2"].map((threadId, i) =>
  makeThread({ threadId, cwd: path, createdSeq: i + 2, title: threadId }),
);
const workspace = makeWorkspace({
  lastSeq: 3,
  repositories: new Map([[path, makeRepository(path, { addedSeq: 1 })]]),
  threads: new Map(threads.map((thread) => [thread.threadId, thread])),
});

const saved = (panes: WorktreePanes, counters: Partial<OpenTabs> = {}): OpenTabs => ({
  ...noOpenTabs,
  panes: { [path]: panes },
  ...counters,
});

/** The App on the repository's folder with `openTabs`, and what the user does in one of its panes. */
const app = Effect.fnUntraced(function* (openTabs?: OpenTabs) {
  const s = yield* HtmlScene.make(AppNoDeps, openTabs === undefined ? {} : { openTabs });
  s.loaded("workspace", workspace).loadedMany("providerModels", loadedModels);
  const act = (action: PaneAction, pane = "pane-0") => s.childEmit(PaneViewNoDeps, paneKey(path, pane), action);
  const inPane = (action: PaneAction, pane = "pane-0") => act(action, pane).resolve(SaveOpenTabs, Component.noop);
  return { s, act, inPane };
});

test("App opens what is picked from a pane's menu among its tabs, and only what is on screen reads", () => {
  Effect.gen(function* () {
    const { s, inPane } = yield* app();
    const auto = autoTabId(path);
    s.expectBound({ newThreads: [auto], ...worktreeChildren(path) });
    expect(hasChild(s, FilesPanelNoDeps)).toBe(false);

    inPane(pickTool("files"));
    expect(paneState(s, path)).toMatchObject({
      activeKey: "files",
      tabs: [{ key: auto }, { key: "files", title: "Files", tool: "files" }],
      alone: true,
    });
    expect(childProps(s, FilesPanelNoDeps, path)).toEqual({
      path,
      name: "hiramake",
      location: { folder: "", at: null, count: 0 },
      connected: true,
      active: true,
    });
    expect(hasChild(s, GitDiffPanelNoDeps)).toBe(false);

    // What comes from a diff is written in the composer behind it
    inPane(pickTool("changes"));
    expect(childProps(s, GitDiffPanelNoDeps, path)).toEqual({
      path,
      connected: true,
      active: true,
      composer: auto,
      atWork: false,
      target: null,
    });
    expect(hasChild(s, FilesPanelNoDeps)).toBe(false);

    // There is one of each, which is shown where it is
    inPane(pickTool("files"));
    expect(paneState(s, path).activeKey).toBe("files");
    expect(tabKeys(s, path)).toEqual([auto, "files", "changes"]);

    // The pull request is read again when its tab comes in front
    inPane(pickTool("pullRequest")).resolve(RefreshPullRequest, Component.noop);
    inPane(PaneAction.SelectedTab({ key: auto }));
    inPane(PaneAction.SelectedTab({ key: "pullRequest" })).resolve(RefreshPullRequest, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App gives a tab that is dropped at a pane's side a pane of its own, and moves one that is dropped on another's tabs", () => {
  const [t1, t2, changes] = [threadTab("t1"), threadTab("t2"), toolTab("changes")];
  Effect.gen(function* () {
    const { s, act, inPane } = yield* app(saved(makePanes(makePane("pane-0", [t1, t2, changes]))));
    expect(paneState(s, path)).toMatchObject({ focused: true, top: true, alone: true });

    act(PaneAction.DroppedTab({ key: "changes", side: "right" })).expectExact(SaveOpenTabs);
    expect(s.pending[0]?.command.args).toEqual({
      openTabs: saved(
        makePanes(makeSplit("row", [makePane("pane-0", [t1, t2]), makePane("pane-1", [changes])]), {
          focused: "pane-1",
          lastThread: "t1",
        }),
        { nextPaneId: 2 },
      ),
    });
    s.resolve(SaveOpenTabs, Component.noop);
    expect(paneState(s, path)).toMatchObject({ activeKey: "t1", focused: false, top: true, alone: false });
    expect(paneState(s, path, "pane-1")).toMatchObject({ activeKey: "changes", focused: true, top: true });
    expect(childProps(s, ThreadPanel, "t1").focused).toBe(false);
    expect(childProps(s, PaneEdgeNoDeps, "edge::0")).toEqual({
      direction: "row",
      from: 0,
      at: 0.5,
      to: 1,
      start: 0,
      length: 1,
    });

    // Below another, it is not at the page's top, so its tabs are not in the toolbar
    inPane(PaneAction.DroppedTab({ key: "t2", side: "bottom" }), "pane-1");
    expect(shownPaneIds(s)).toEqual(["pane-0", "pane-1", "pane-2"]);
    expect(paneState(s, path, "pane-2")).toMatchObject({ activeKey: "t2", focused: true, top: false });
    expect(childProps(s, PaneEdgeNoDeps, "edge:1:0")).toMatchObject({ direction: "column", start: 0.5, length: 0.5 });

    // Both threads are before the user, and the diff's comments and the keys go to the one they are in
    const focused = () => ["t1", "t2"].filter((id) => childProps(s, ThreadPanel, id).focused);
    expect(childProps(s, GitDiffPanelNoDeps, path)).toMatchObject({ composer: "t2" });
    expect(focused()).toEqual(["t2"]);
    inPane(PaneAction.Focused());
    expect(childProps(s, GitDiffPanelNoDeps, path)).toMatchObject({ composer: "t1" });
    expect(focused()).toEqual(["t1"]);
    act(PaneAction.Focused()).expectNone();

    // Where it is already, nothing changes
    act(PaneAction.DroppedTab({ key: "t2", side: null }), "pane-2").expectNone();
    act(PaneAction.DroppedTab({ key: "t2", side: "left" }), "pane-2").expectNone();

    // On another pane's tabs it joins them, and the pane it leaves empty is gone
    inPane(PaneAction.DroppedTab({ key: "t2", side: null }));
    expect(shownPaneIds(s)).toEqual(["pane-0", "pane-1"]);
    expect(paneState(s, path)).toMatchObject({ activeKey: "t2", focused: true, tabs: [{ key: "t1" }, { key: "t2" }] });
    expect(hasChild(s, PaneEdgeNoDeps, "edge:1:0")).toBe(false);

    // A pane goes with its last tab
    inPane(PaneAction.ClosedTab({ key: "changes" }), "pane-1");
    expect(shownPaneIds(s)).toEqual(["pane-0"]);
    expect(paneState(s, path).alone).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App gives room of one pane to another as the edge between them is dragged, and saves once it is let go", () => {
  Effect.gen(function* () {
    const { s } = yield* app(saved(threadBesideTools([threadTab("t1")], ["changes"]), { nextPaneId: 2 }));
    const edge = () => childProps(s, PaneEdgeNoDeps, "edge::0");
    s.childEmit(PaneEdgeNoDeps, "edge::0", PaneEdgeEvents.Resized({ share: 0.25 })).expectNone();
    expect(edge()).toMatchObject({ from: 0, at: 0.25, to: 1 });
    s.childEmit(PaneEdgeNoDeps, "edge::0", PaneEdgeEvents.Resized({ share: 0.75 })).expectNone();
    expect(edge().at).toBe(0.75);

    s.childEmit(PaneEdgeNoDeps, "edge::0", PaneEdgeEvents.FinishedResizing()).expectExact(SaveOpenTabs);
    expect(s.pending[0]?.command.args).toMatchObject({
      openTabs: { panes: { [path]: { root: { parts: [{ size: 1.5 }, { size: 0.5 }] } } } },
    });
    s.resolve(SaveOpenTabs, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("PaneEdge reports its drag, and is marked while it is dragged", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaneEdgeNoDeps, { direction: "row", from: 0, at: 0.5, to: 1, start: 0, length: 1 });
    const edge = HtmlLocator.role("separator", { name: "Resize pane" });
    s.expectMount(DragPaneEdge({ direction: "row" }))
      .expect(edge)
      .toHaveAttribute("class", /border-transparent/)
      .mounted(DragPaneEdge, PaneEdgeDrag.Moved({ share: 0.3 }))
      .emitted(PaneEdgeEvents.Resized({ share: 0.3 }))
      .expect(edge)
      .toHaveAttribute("class", /(^| )border-cy/)
      .mounted(DragPaneEdge, PaneEdgeDrag.Ended())
      .emitted(PaneEdgeEvents.FinishedResizing())
      .expect(edge)
      .toHaveAttribute("class", /border-transparent/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App writes a comment on a diff in the thread behind it, and shows that one only to send it", () => {
  const comment = { passage: "src/a.ts:1\n+a", comment: "why?", send: false };
  const commented = (send: boolean) => GitDiffPanelEvents.Commented({ ...comment, send });
  Effect.gen(function* () {
    // With both on screen the comment needs no word about where it went
    const beside = yield* app(saved(threadBesideTools([threadTab("t1")], ["changes"], { focused: "pane-1" })));
    beside.s.childEmit(GitDiffPanelNoDeps, path, commented(false)).expectExact(AddPassageComment);
    expect(beside.s.pending[0]?.command.args).toEqual({ tabId: "t1", comment });
    beside.s.resolve(AddPassageComment, Component.noop);

    // A comment that is only added leaves the user at the diff, and one that is sent shows the thread
    const { s } = yield* app(
      saved(makePanes(makePane("pane-0", [threadTab("t1"), toolTab("changes")], "changes"), { lastThread: "t1" })),
    );
    s.childEmit(GitDiffPanelNoDeps, path, commented(false)).expectExact(AddPassageComment, ShowToast);
    expect(s.pending[0]?.command.args).toEqual({ tabId: "t1", comment });
    s.resolve(AddPassageComment, Component.noop).resolve(ShowToast, Component.noop);
    expect(paneState(s, path).activeKey).toBe("changes");
    s.childEmit(GitDiffPanelNoDeps, path, commented(true)).expectExact(SaveOpenTabs, AddPassageComment);
    s.resolve(SaveOpenTabs, Component.noop).resolve(AddPassageComment, Component.noop);
    expect(paneState(s, path).activeKey).toBe("t1");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows what a turn changed beside the thread, again each time it is pressed", () => {
  const place = { threadId: "t1", turnId: "turn-1", file: "src/a.ts" };
  Effect.gen(function* () {
    const { s } = yield* app(saved(threadBesideTools([threadTab("t1")], ["files"])));
    for (const count of [1, 2]) {
      s.childEmit(ThreadPanel, "t1", ThreadPanelEvents.OpenedChanges(place)).resolve(SaveOpenTabs, Component.noop);
      expect(childProps(s, GitDiffPanelNoDeps, path)).toMatchObject({ active: true, target: { ...place, count } });
    }
    expect(paneState(s, path).activeKey).toBe("t1");
    expect(tabKeys(s, path, "pane-1")).toEqual(["files", "changes"]);
    // Of a thread that is gone there is nothing to show
    s.childEmit(ThreadPanel, "t1", ThreadPanelEvents.OpenedChanges({ ...place, threadId: "gone" })).expectExact();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App goes to the worktree of a delegate for what that one changed, and leaves the keyboard alone", () => {
  const sample = sampleWorkspace();
  const delegate = makeThread({
    threadId: "d1",
    delegatedBy: "t-main",
    repositoryId: FIXTURE_CWD,
    worktreeId: FEAT_WORKTREE,
    cwd: FEAT_WORKTREE,
  });
  const panes = {
    [FIXTURE_CWD]: makePanes(makePane("pane-0", [threadTab("t-main")])),
    [FEAT_WORKTREE]: makePanes(
      makeSplit("row", [
        makePane("pane-0", [threadTab("t-feat")]),
        makePane("pane-1", [toolTab("files")]),
        makePane("pane-2", [toolTab("terminal-1")]),
      ]),
    ),
  };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { openTabs: { ...noOpenTabs, panes, nextPaneId: 3 } });
    s.loaded("workspace", { ...sample, threads: new Map([...sample.threads, ["d1", delegate]]) })
      .loadedMany("providerModels", loadedModels)
      .childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: FIXTURE_CWD }));
    const place = { threadId: "d1", turnId: "turn-1", file: "src/a.ts" };
    s.childEmit(ThreadPanel, "t-main", ThreadPanelEvents.OpenedChanges(place)).resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, SidebarNoDeps).activePath).toBe(FEAT_WORKTREE);
    expect(tabKeys(s, FEAT_WORKTREE, "pane-1")).toEqual(["files", "changes"]);
    expect(childProps(s, GitDiffPanelNoDeps, FEAT_WORKTREE)).toMatchObject({
      active: true,
      target: { ...place, count: 1 },
    });
    expect(childProps(s, TerminalPanelNoDeps).takesKeyboard).toBe(false);
    s.loaded("terminals", []);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App forgets what was opened in a repository that is removed, also once it is added again", () => {
  const place = { threadId: "t1", turnId: "turn-1", file: "src/a.ts" };
  Effect.gen(function* () {
    const { s, inPane } = yield* app(saved(threadBesideTools([threadTab("t1")], ["files"])));
    s.childEmit(ThreadPanel, "t1", ThreadPanelEvents.OpenedChanges(place)).resolve(SaveOpenTabs, Component.noop);
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveRepository({ cwd: path }))
      .resolve(ConfirmRemoveRepository, true)
      .resolve(RemoveRepository, Component.noop)
      .resolve(SaveOpenTabs, Component.noop)
      .resolve(SaveLayout, Component.noop)
      .loaded("workspace", makeWorkspace({ lastSeq: 4 }))
      .loaded("workspace", workspace);
    inPane(pickTool("changes"));
    expect(childProps(s, GitDiffPanelNoDeps, path)).toMatchObject({ active: true, target: null });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows a file in a tab of its own, at the lines it is opened at", () => {
  const key = (file: string) => `${path}//file:${file}`;
  Effect.gen(function* () {
    const { s, inPane } = yield* app(saved(threadBesideTools([threadTab("t1")], ["files"])));
    const save = () => s.resolve(SaveOpenTabs, Component.noop);
    s.childEmit(FilesPanelNoDeps, path, FilesPanelEvents.OpenedFile({ file: "src/a.ts" }));
    save();
    expect(paneState(s, path, "pane-1")).toMatchObject({
      activeKey: "file:src/a.ts",
      tabs: [{ key: "files" }, { key: "file:src/a.ts", title: "a.ts", tool: "file:src/a.ts", file: "code" }],
    });
    expect(childProps(s, FilePanelNoDeps, key("src/a.ts"))).toEqual({
      path,
      file: "src/a.ts",
      connected: true,
      active: true,
      composer: "t1",
      target: null,
    });

    // One that a reply names, at its lines: again each time it is pressed
    const reference = { text: "a.ts:3-5", file: "src/a.ts", lines: { from: 3, to: 5 } };
    for (const count of [1, 2]) {
      s.childEmit(ThreadPanel, "t1", ThreadPanelEvents.OpenedFile({ reference }));
      save();
      expect(childProps(s, FilePanelNoDeps, key("src/a.ts")).target).toEqual({ from: 3, to: 5, count });
    }
    expect(tabKeys(s, path, "pane-1")).toEqual(["files", "file:src/a.ts"]);

    // Another file of the same name is told apart by its folder
    s.childEmit(FilePanelNoDeps, key("src/a.ts"), FilePanelEvents.OpenedFile({ file: "lib/a.ts", lines: null }));
    save();
    expect(paneState(s, path, "pane-1").tabs.map(({ title }) => title)).toEqual(["Files", "a.ts – src", "a.ts – lib"]);

    // A file that is opened again after its tab was closed begins at its top
    inPane(PaneAction.ClosedTab({ key: "file:src/a.ts" }), "pane-1");
    s.expectBound({ panels: ["t1"], files: [path], openFiles: [key("lib/a.ts")], ...worktreeChildren(path) });
    inPane(PaneAction.SelectedTab({ key: "files" }), "pane-1");
    s.childEmit(FilesPanelNoDeps, path, FilesPanelEvents.OpenedFile({ file: "src/a.ts" }));
    save();
    expect(childProps(s, FilePanelNoDeps, key("src/a.ts")).target).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps the folder that the list of files shows, and shows an open file in it", () => {
  Effect.gen(function* () {
    const { s, inPane } = yield* app(saved(threadBesideTools([threadTab("t1")], ["files"])));
    const location = () => childProps(s, FilesPanelNoDeps, path).location;
    const enter = (folder: string) => s.childEmit(FilesPanelNoDeps, path, FilesPanelEvents.EnteredFolder({ folder }));
    enter("src/app");
    expect(location()).toEqual({ folder: "src/app", at: null, count: 1 });
    // Out of a folder, the user is at it
    enter("src");
    expect(location()).toEqual({ folder: "src", at: "src/app", count: 2 });

    s.childEmit(FilesPanelNoDeps, path, FilesPanelEvents.OpenedFile({ file: "lib/deep/b.ts" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    s.childEmit(FilePanelNoDeps, `${path}//file:lib/deep/b.ts`, FilePanelEvents.ShownInList()).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(paneState(s, path, "pane-1").activeKey).toBe("files");
    expect(location()).toEqual({ folder: "lib/deep", at: "lib/deep/b.ts", count: 3 });

    // It is there again after another tab
    inPane(PaneAction.SelectedTab({ key: "file:lib/deep/b.ts" }), "pane-1");
    inPane(PaneAction.SelectedTab({ key: "files" }), "pane-1");
    expect(location().folder).toBe("lib/deep");
  }).pipe(Effect.scoped, Effect.runSync);
});
