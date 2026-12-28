import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { SidebarAction, TabBarAction } from "@hiramake/protocol/window";
import { AppNoDeps } from "../../src/components/app/App";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import {
  makeProject,
  makeThread,
  makeWorkspace,
  makeWorktree,
  sampleProviderCatalog,
} from "../../src/fixtures/workspace";
import { CommandError, MarkThreadRead } from "../../src/services/Commands";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { childProps } from "./lib/scene";

const app = "/code/app";
const feature = "/wt/feature";

/** Two threads in the project's folder and one in a worktree, of which those named are unread. */
const workspaceWith = (lastSeq: number, ...unread: ReadonlyArray<string>) => {
  const thread = (threadId: string, worktreeId: string | null) =>
    makeThread({ threadId, projectId: app, worktreeId, cwd: worktreeId ?? app, unread: unread.includes(threadId) });
  return makeWorkspace({
    lastSeq,
    projects: new Map([[app, makeProject(app)]]),
    worktrees: new Map([[feature, makeWorktree(feature, app, "feature")]]),
    threads: new Map([
      ["t1", thread("t1", null)],
      ["t2", thread("t2", null)],
      ["t3", thread("t3", feature)],
    ]),
  });
};

const openTabs = {
  tabs: {
    [app]: {
      items: [
        { _tag: "Thread" as const, threadId: "t1" },
        { _tag: "Thread" as const, threadId: "t2" },
      ],
      active: "t1",
    },
    [feature]: { items: [{ _tag: "Thread" as const, threadId: "t3" }], active: "t3" },
  },
  nextTabId: 1,
  fullTabOrders: {},
};

test("App marks the unread threads, and reads the one shown once the window is in front", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { openTabs });
    s.loaded("workspace", workspaceWith(1, "t1", "t2", "t3")).loaded("providerModels", {
      providers: sampleProviderCatalog,
    });
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: app }));
    /** Of the project, and of each of its worktrees. */
    const counts = () => {
      const [project] = childProps(s, SidebarNoDeps).projects;
      return [project!.unreadCount, ...project!.worktrees.map(({ unreadCount }) => unreadCount)];
    };
    const marked = () =>
      childProps(s, WorktreeViewNoDeps, `worktree:${app}`)
        .tabs.filter(({ unread }) => unread)
        .map(({ key }) => key);
    const inFront = (inFront: boolean) =>
      s.subscription("window-in-front", AppMessage.ChangedWindowInFront({ inFront }));
    const saw = (threadId: string) =>
      s.subscription(`unread-thread-watched:${JSON.stringify(threadId)}`, AppMessage.SawUnreadThread({ threadId })).expectExact(MarkThreadRead);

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

    s.childEmit(WorktreeViewNoDeps, `worktree:${app}`, TabBarAction.SelectedTab({ key: "t2" })).resolve(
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
