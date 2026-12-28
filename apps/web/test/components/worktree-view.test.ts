import { expect, test } from "bun:test";
import { TabBarAction, type TabBarState } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { ShowTabBar } from "../../src/components/app/lib/windowParts";
import { buildTabBarState, WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import { makeProject, makeThread, makeWorkspace } from "../../src/fixtures/workspace";
import { findWorktree } from "../../src/state/WorkspaceState";

test("buildTabBarState sums up the threads, those that only start, and the composers", () => {
  const path = "/Users/me/hiramake";
  const thread = makeThread({ threadId: "t1", cwd: path, title: "Task", provider: "antigravity", status: "running" });
  const workspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([[path, makeProject(path)]]),
    threads: new Map([[thread.threadId, thread]]),
  });
  const active = { _tag: "NewThread", id: "new-1" } as const;
  const state = buildTabBarState({
    entry: findWorktree(workspace, path)!,
    workspace,
    tabs: {
      items: [{ _tag: "Thread", threadId: "t1" }, { _tag: "Thread", threadId: "t-new" }, active],
      active: "new-1",
    },
    active,
    panel: null,
    watchedThread: null,
  });
  expect(state).toEqual({
    path,
    activeKey: "new-1",
    tabs: [
      { key: "t1", title: "Task", naming: false, provider: "antigravity", running: true, approvals: 0, unread: false },
      { key: "t-new", title: "開始中…", naming: false, provider: null, running: true, approvals: 0, unread: false },
      { key: "new-1", title: "新しいスレッド", naming: false, provider: null, running: false, approvals: 0, unread: false },
    ],
    panel: null,
  });
});

test("WorktreeView has the app show its tabs, and passes on what the user does with them", () => {
  const state: TabBarState = {
    path: "/Users/me/hiramake",
    activeKey: "t1",
    tabs: [{ key: "t1", title: "Task", naming: false, provider: "claude", running: false, approvals: 0, unread: false }],
    panel: { tabs: { items: ["changes"], active: "changes" }, front: false, order: ["changes", "t1"] },
  };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeViewNoDeps, state, {
      slots: (h) => ({ content: h.div.attr("data-testid", "slot").children("Active panel") }),
    });
    s.expectMount(ShowTabBar({ state })).expect(Locator.testId("slot")).toHaveText("Active panel");
    const action = TabBarAction.SelectedTab({ key: "t1" });
    s.mounted(ShowTabBar, action).emitted(action);
    s.props({ ...state, activeKey: null }).expectMount(ShowTabBar({ state: { ...state, activeKey: null } }));
  }).pipe(Effect.scoped, Effect.runSync);
});
