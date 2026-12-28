import { expect, test } from "bun:test";
import { SidebarAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import { ThreadPanel, ThreadPanelEvents } from "../../src/components/thread/ThreadPanel";
import { FEAT_WORKTREE, FIXTURE_CWD, makeThread, sampleProviderCatalog, sampleWorkspace } from "../../src/fixtures/workspace";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { AddPassageComment } from "../../src/services/PassageComments";
import { childProps } from "./lib/scene";

/** The app with the thread of the project's folder on screen, and one of its delegates there too. */
const makeScene = Effect.fnUntraced(function* () {
  const workspace = sampleWorkspace();
  const delegate = makeThread({ threadId: "d1", delegatedBy: "t-feat", projectId: FIXTURE_CWD, worktreeId: FEAT_WORKTREE });
  const s = yield* HtmlScene.make(AppNoDeps, {
    openTabs: {
      tabs: { [FIXTURE_CWD]: { items: [{ _tag: "Thread", threadId: "t-main" }], active: "t-main" } },
      nextTabId: 1,
      fullTabOrders: {},
    },
  });
  s.loaded("workspace", { ...workspace, threads: new Map([...workspace.threads, ["d1", delegate]]) }).loaded(
    "providerModels",
    { providers: sampleProviderCatalog },
  );
  s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: FIXTURE_CWD }));
  return s;
});

const tabs = (s: Parameters<typeof childProps>[0], path: string) => childProps(s, WorktreeViewNoDeps, `worktree:${path}`);

test("App quotes a forwarded reply in the draft of the thread it is for, and shows that", () => {
  Effect.gen(function* () {
    const s = yield* makeScene();
    s.childEmit(ThreadPanel, "t-main", ThreadPanelEvents.Forwarded({ from: "t-main", to: "t-feat", text: "Done\n" }));
    s.expectExact(SaveOpenTabs, AddPassageComment);
    expect(s.pending[1]?.command.args).toEqual({
      tabId: "t-feat",
      comment: { passage: "@thread:t-main\nDone", comment: "", send: false },
    });
    s.resolve(SaveOpenTabs, Component.noop).resolve(AddPassageComment, Component.noop);
    expect(tabs(s, FEAT_WORKTREE)).toMatchObject({ activeKey: "t-feat" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens a composer next to the thread for a reply that a new one is to start with", () => {
  Effect.gen(function* () {
    const s = yield* makeScene();
    s.childEmit(ThreadPanel, "t-main", ThreadPanelEvents.Forwarded({ from: "t-main", to: null, text: "Done" }));
    s.expectExact(SaveOpenTabs, AddPassageComment);
    expect(s.pending[1]?.command.args).toMatchObject({ tabId: "new-1" });
    s.resolve(SaveOpenTabs, Component.noop).resolve(AddPassageComment, Component.noop);
    expect(tabs(s, FIXTURE_CWD)).toMatchObject({ activeKey: "new-1", tabs: [{ key: "t-main" }, { key: "new-1" }] });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens a thread that a message names, and for a delegate the one it works for", () => {
  Effect.gen(function* () {
    const s = yield* makeScene();
    const open = (threadId: string) => s.childEmit(ThreadPanel, "t-main", ThreadPanelEvents.OpenedThread({ threadId }));
    open("t-gone").expectNone();
    open("d1").resolve(SaveOpenTabs, Component.noop);
    expect(tabs(s, FEAT_WORKTREE)).toMatchObject({ activeKey: "t-feat" });
  }).pipe(Effect.scoped, Effect.runSync);
});
