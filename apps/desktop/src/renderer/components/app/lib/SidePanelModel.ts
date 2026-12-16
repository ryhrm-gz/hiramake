import { Schema } from "effect"
import { UiSchema } from "effect/ui"

export const SidePanelTab = Schema.Literals(["files", "changes"])
export type SidePanelTab = typeof SidePanelTab.Type

export const sidePanelTabs: ReadonlyArray<{ readonly value: SidePanelTab; readonly label: string }> = [
  { value: "files", label: "ファイル" },
  { value: "changes", label: "変更" },
]

export const DEFAULT_SIDE_PANEL_WIDTH = 640
export const MIN_SIDE_PANEL_WIDTH = 340
/** What the sidebar (`w-65`) and the narrowest chat area take, which the panel never grows into. */
export const RESERVED_WIDTH = 260 + 340

/** The panel's width as CSS: the one asked for, as far as the window has room (`cqw` is the app's width). */
export const sidePanelWidthCss = (width: number): string =>
  `max(${MIN_SIDE_PANEL_WIDTH}px, min(${width}px, 100cqw - ${RESERVED_WIDTH}px))`

export const SidePanelMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: SidePanelTab },
  StartedDrag: {},
  DraggedEdge: { width: Schema.Int },
  EndedDrag: {},
  FinishedClosing: {},
})
export type SidePanelMessage = typeof SidePanelMessage.Type

export const SidePanelEvents = UiSchema.TaggedEnum({
  SelectedTab: { tab: SidePanelTab },
  Resized: { width: Schema.Int },
  /** The panel has slid out, and what it showed is gone from the page. */
  Closed: {},
})
export type SidePanelEvents = typeof SidePanelEvents.Type
