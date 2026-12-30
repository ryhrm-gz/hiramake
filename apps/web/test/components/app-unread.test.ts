import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { SidebarAction, PaneAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import {
  makeRepository,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import { CommandError, MarkThreadRead } from "../../src/services/Commands";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { makePane, makePanes, threadTab } from "../../src/fixtures/panes";
import { noOpenTabs } from "../../src/state/OpenTabs";
import { childProps, paneKey, paneState } from "./lib/scene";

const app = "/code/app";
const feature = "/wt/feature";

/** Two threads in the repository's folder and one in a worktree, of which those named are unread. */
const workspaceWith = (lastSeq: number, ...unread: ReadonlyArray<string>) => {
  const thread = (threadId: string, worktreeId: string | null) =>
    makeThread({ threadId, repositoryId: app, worktreeId, cwd: worktreeId ?? app, unread: unread.includes(threadId) });
  return makeWorkspace({
    lastSeq,
    repositories: new Map([[app, makeRepository(app)]]),
    worktrees: new Map([[feature, makeWorktree(feature, app, "feature")]]),
    threads: new Map([
      ["t1", thread("t1", null)],
      ["t2", thread("t2", null)],
      ["t3", thread("t3", feature)],
    ]),
  });
};

const openTabs = {
  ...noOpenTabs,
  panes: {
    [app]: makePanes(makePane("pane-0", [threadTab("t1"), threadTab("t2")])),
    [feature]: makePanes(makePane("pane-0", [threadTab("t3")])),
  },
};

test("App marks the unread threads, and reads the one shown once the window is in front", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { openTabs });
    s.loaded("workspace", workspaceWith(1, "t1", "t2", "t3")).loaded("providerModels", {
      providers: sampleProviderCatalog,
    });
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: app }));
    /** Of the repository, and of each of its worktrees. */
    const counts = () => {
      const [repository] = childProps(s, SidebarNoDeps).repositories;
      return [repository!.unreadCount, ...repository!.worktrees.map(({ unreadCount }) => unreadCount)];
    };
    const marked = () =>
      paneState(s, app)
        .tabs.filter(({ unread }) => unread)
        .map(({ key }) => key);
    const inFront = (inFront: boolean) =>
      s.subscription("window-in-front", AppMessage.ChangedWindowInFront({ inFront }));
    const saw = (threadId: string) =>
      s
        .subscription(`unread-thread-watched:${JSON.stringify(threadId)}`, AppMessage.SawUnreadThread({ threadId }))
        .expectExact(MarkThreadRead);

    // Behind another app's window nothing is read.
    expect(counts()).toEqual([3, 2, 1]);
    expect(marked()).toEqual(["t1", "t2"]);

    // The mark is gone at once, and the server is told.
    inFront(true);
    expect(counts()).toEqual([2, 1, 1]);
    expect(marked()).toEqual(["t2"]);
    saw("t1");
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" });
    s.resolve(MarkThreadRead, Component.noop).loaded("workspace", workspaceWith(2, "t2", "t3"));

    s.childEmit(PaneViewNoDeps, paneKey(app), PaneAction.SelectedTab({ key: "t2" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(marked()).toEqual([]);
    // It could not be told, so the mark is back once the user leaves.
    saw("t2").fail(MarkThreadRead, new CommandError({ message: "offline" }));
    expect(childProps(s, SidebarNoDeps).error).toBeNull();
    inFront(false);
    expect(marked()).toEqual(["t2"]);
  }).pipe(Effect.scoped, Effect.runSync);
});
