import { test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Sortable } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { RevealSelected } from "../../src/renderer/components/kit/lib/RevealSelected";
import { FollowDraggedTab } from "../../src/renderer/components/app/lib/FollowDraggedTab";
import { SlideReorderedTabs } from "../../src/renderer/components/app/lib/SlideReorderedTabs";
import { WorktreeViewEvents, WorktreeViewNoDeps } from "../../src/renderer/components/app/WorktreeView";

test("WorktreeViewNoDeps renders tabs and slot content", () => {
  const props: Component.Props<typeof WorktreeViewNoDeps> = {
    entryPath: "/Users/me/hiramake",
    entryLabel: "main",
    activeKey: "t-old",
    tabs: [
      { key: "t-old", title: "Earlier task", provider: "claude", running: false, approvals: 0 },
      { key: "t-recent", title: "Latest task", provider: "antigravity", running: true, approvals: 1 },
    ],
    sidebarOpen: true,
  };

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeViewNoDeps, props, {
      slots: (h) => ({
        content: h.div.attr("data-testid", "slot-panel").children("Active panel"),
        branch: h.div.attr("data-testid", "slot-branch").children("main"),
        rail: h.div.attr("data-testid", "slot-rail").children("tools"),
      }),
    });

    s.expectMount(Sortable.TrackDrag({ orientation: "horizontal" }))
      .expectMount(FollowDraggedTab())
      .expectMount(SlideReorderedTabs())
      .expectMount(RevealSelected({ selected: true, label: "Earlier task" }))
      .expectMount(RevealSelected({ selected: false, label: "Latest task" }))
      .expect(HtmlLocator.role("img", { name: "Claude" }))
      .toExist()
      .expect(HtmlLocator.role("img", { name: "Antigravity" }))
      .toExist()
      .expect(HtmlLocator.role("tab", { name: /Earlier task/ }))
      .toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: /Latest task/ }))
      .toHaveAttribute("aria-selected", "false")
      .expect(Locator.testId("slot-panel"))
      .toHaveText("Active panel")
      .expect(Locator.testId("slot-branch"))
      .toHaveText("main")
      .expect(Locator.testId("slot-rail"))
      .toHaveText("tools")
      .click(HtmlLocator.role("button", { name: "新しいタブ" }))
      .emitted(WorktreeViewEvents.ClickedNewTab())
      .click(HtmlLocator.role("button", { name: "タブ「Earlier task」を閉じる" }))
      .emitted(WorktreeViewEvents.ClosedTab({ key: "t-old" }))
      // The tab that becomes active is the one scrolled into view
      .props({ ...props, activeKey: "t-recent" })
      .expectMount(RevealSelected({ selected: false, label: "Earlier task" }))
      .expectMount(RevealSelected({ selected: true, label: "Latest task" }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("WorktreeViewNoDeps shows a dragged tab where it would land and reports the move on drop", () => {
  const entryPath = "/Users/me/hiramake";
  const tab = (key: string) => ({ key, title: key, provider: null, running: false, approvals: 0 });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      WorktreeViewNoDeps,
      {
        entryPath,
        entryLabel: "main",
        activeKey: "a",
        tabs: [tab("a"), tab("b"), tab("c")],
        sidebarOpen: true,
      },
      { slots: () => ({ content: [], branch: [], rail: [] }) },
    );
    const from = { list: entryPath, index: 0 };
    const expectOrder = (order: Record<string, string>) => {
      for (const [key, value] of Object.entries(order)) {
        s.expect(Locator.attr(Sortable.item, key)).toHaveStyle({ order: value });
      }
    };

    s.expectMount(FollowDraggedTab()).expectMount(SlideReorderedTabs());
    for (const key of ["a", "b", "c"]) s.expectMount(RevealSelected({ selected: key === "a", label: key }));
    s.expect(Locator.testId("dragged-tab")).toBeAbsent();
    s.mounted(Sortable.TrackDrag, { _tag: "Started", id: "a", from });
    expectOrder({ a: "0", b: "1", c: "2" });
    // The tab is held up under the pointer, and leaves its slot behind
    s.expect(Locator.testId("dragged-tab")).toHaveText("a");
    s.mounted(Sortable.TrackDrag, { _tag: "Over", id: "a", to: { list: entryPath, index: 2 } });
    expectOrder({ a: "2", b: "0", c: "1" });

    // Off the tab bar, and once cancelled, the tabs are back in their places
    s.mounted(Sortable.TrackDrag, { _tag: "Out", id: "a" });
    expectOrder({ a: "0", b: "1", c: "2" });
    s.mounted(Sortable.TrackDrag, { _tag: "Over", id: "a", to: { list: entryPath, index: 1 } }).mounted(
      Sortable.TrackDrag,
      { _tag: "Cancelled", id: "a" },
    );
    expectOrder({ a: "0", b: "1", c: "2" });
    s.expect(Locator.testId("dragged-tab")).toBeAbsent();

    s.mounted(Sortable.TrackDrag, { _tag: "Started", id: "a", from })
      .mounted(Sortable.TrackDrag, { _tag: "Dropped", id: "a", from, to: { list: entryPath, index: 2 } })
      .emitted(WorktreeViewEvents.MovedTab({ key: "a", to: 2 }));
  }).pipe(Effect.scoped, Effect.runSync);
});
