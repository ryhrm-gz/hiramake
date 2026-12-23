import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { makeProject, makeThread, makeWorkspace, makeWorktree } from "./lib/builders";
import { childProps } from "./lib/scene";

test("App opens the thread picked in a notification, in whatever worktree it is", () => {
  const app = "/code/app";
  const feature = "/wt/feature";
  const removed = "/wt/removed";
  const gone = "/code/gone";
  const thread = (threadId: string, projectId: string, worktreeId: string | null, createdSeq: number) =>
    makeThread({ threadId, projectId, worktreeId, cwd: worktreeId ?? projectId, createdSeq });
  const threads = [
    thread("t-feature", app, feature, 1),
    thread("t-kept", app, removed, 2),
    thread("t-gone", gone, null, 3),
    thread("t-app", app, null, 4),
  ];
  const workspace = makeWorkspace({
    lastSeq: 4,
    projects: new Map([
      [app, makeProject(app)],
      [gone, { ...makeProject(gone), removed: true }],
    ]),
    worktrees: new Map([
      [feature, makeWorktree(feature, app, "feature")],
      [removed, { ...makeWorktree(removed, app, "removed"), removed: true }],
    ]),
    threads: new Map(threads.map((item) => [item.threadId, item])),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps).activePath).toBe(app);
    const pick = (threadId: string) => s.subscription("threads-to-open", AppMessage.PickedNotifiedThread({ threadId }));

    pick("t-feature").resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, SidebarNoDeps).activePath).toBe(feature);
    expect(childProps(s, WorktreeViewNoDeps, `worktree:${feature}`)).toMatchObject({
      activeKey: "t-feature",
      tabs: [{ key: "t-feature" }],
    });

    // The worktree is no longer there, so the thread is with the project's own. What was being written there stays.
    pick("t-kept").resolve(SaveOpenTabs, Component.noop);
    expect(childProps(s, SidebarNoDeps).activePath).toBe(app);
    expect(childProps(s, WorktreeViewNoDeps, `worktree:${app}`)).toMatchObject({
      activeKey: "t-kept",
      tabs: [{ key: `auto:${app}` }, { key: "t-kept" }],
    });

    pick("t-gone").expectNone();
    pick("t-deleted").expectNone();
    expect(childProps(s, WorktreeViewNoDeps, `worktree:${app}`).activeKey).toBe("t-kept");
  }).pipe(Effect.scoped, Effect.runSync);
});
