import { test } from "bun:test";
import { Effect } from "effect";
import { Collapsible, CollapsibleEvents, Tabs } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { DragPanelEdge, PanelEdgeDrag } from "../../src/renderer/components/app/lib/DragPanelEdge";
import { SidePanelEvents } from "../../src/renderer/components/app/lib/SidePanelModel";
import { SidePanelNoDeps } from "../../src/renderer/components/app/SidePanel";
import { RevealSelected } from "../../src/renderer/components/kit/lib/RevealSelected";
import { selectTab } from "./lib/scene";

test("SidePanel reports the pointer at its edge while it is closed, and elsewhere while it is held out", () => {
  const closed = { open: false, peeking: false, tab: "files", width: 520 } as const;
  const edge = Locator.testId("side-panel-edge");
  const backdrop = Locator.testId("side-panel-backdrop");
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SidePanelNoDeps, closed, { slots: () => ({ content: [] }) });
    s.expect(backdrop)
      .toBeAbsent()
      .fire(edge, "pointerenter", { pointerType: "touch" })
      .expectIgnored()
      .fire(edge, "pointerenter", { pointerType: "mouse" })
      .emitted(SidePanelEvents.EnteredEdge());
  }).pipe(Effect.scoped, Effect.runSync);
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SidePanelNoDeps, { ...closed, peeking: true }, { slots: () => ({ content: [] }) });
    s.expectMount(RevealSelected({ selected: false, label: "変更" }))
      .expectMount(RevealSelected({ selected: true, label: "ファイル" }))
      .expectMount(RevealSelected({ selected: false, label: "履歴" }))
      .expectMount(DragPanelEdge())
      .fire(backdrop, "pointerenter", { pointerType: "mouse" })
      .emitted(SidePanelEvents.Left());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SidePanel reports its tabs, the drag of its edge, and the end of its slide", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      SidePanelNoDeps,
      { open: true, peeking: false, tab: "files", width: 520 },
      {
        slots: (h) => ({ content: h.div.attr("data-testid", "slot").children("Content") }),
      },
    );
    const edge = HtmlLocator.role("separator", { name: "サイドパネルの幅を調整" });
    s.expect(HtmlLocator.role("tab", { name: "ファイル" }))
      .toHaveAttribute("aria-selected", "true")
      .expect(HtmlLocator.role("tab", { name: "変更" }))
      .toHaveAttribute("aria-selected", "false")
      .expect(Locator.testId("slot"))
      .toHaveText("Content")
      .expectMount(RevealSelected({ selected: false, label: "変更" }))
      .expectMount(RevealSelected({ selected: true, label: "ファイル" }))
      .expectMount(RevealSelected({ selected: false, label: "履歴" }))
      .expectMount(DragPanelEdge())
      .childEmit(Tabs, selectTab("changes"))
      .emitted(SidePanelEvents.SelectedTab({ tab: "changes" }))
      .mounted(DragPanelEdge, PanelEdgeDrag.Started())
      .expect(edge)
      .toHaveAttribute("class", /(^| )border-bl/)
      .mounted(DragPanelEdge, PanelEdgeDrag.Moved({ width: 480 }))
      .emitted(SidePanelEvents.Resized({ width: 480 }))
      .mounted(DragPanelEdge, PanelEdgeDrag.Ended())
      .emitted(SidePanelEvents.FinishedResizing())
      .expect(edge)
      .toHaveAttribute("class", /border-transparent/)
      .childEmit(Collapsible, CollapsibleEvents.Settled({ open: true }))
      .childEmit(Collapsible, CollapsibleEvents.Settled({ open: false }))
      .emitted(SidePanelEvents.Closed());
  }).pipe(Effect.scoped, Effect.runSync);
});
