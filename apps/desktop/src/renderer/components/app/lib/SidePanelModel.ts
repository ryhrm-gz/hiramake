import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import historySvg from "@tabler/icons/outline/history.svg" with { type: "text" }
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" }
import changesSvg from "@tabler/icons/outline/file-diff.svg" with { type: "text" }
import { defineIcon } from "../../icon/Icon"

export const SidePanelTab = Schema.Literals(["changes", "files", "history"])
export type SidePanelTab = typeof SidePanelTab.Type

export const sidePanelTabs: ReadonlyArray<{
  readonly value: SidePanelTab
  readonly label: string
  readonly icon: ReturnType<typeof defineIcon>
}> = [
  { value: "changes", label: "変更", icon: defineIcon(changesSvg) },
  { value: "files", label: "ファイル", icon: defineIcon(folderSvg) },
  { value: "history", label: "履歴", icon: defineIcon(historySvg) },
]

export const DEFAULT_SIDE_PANEL_WIDTH = 640
export const MIN_SIDE_PANEL_WIDTH = 340
/** What the sidebar (`w-65`), the narrowest chat area and the rail (`w-11`) take, which the panel never grows into. */
export const RESERVED_WIDTH = 260 + 340 + 44

/** The panel's width as CSS: the one asked for, as far as the window has room (`cqw` is the app's width). */
export const sidePanelWidthCss = (width: number): string =>
  `max(${MIN_SIDE_PANEL_WIDTH}px, min(${width}px, 100cqw - ${RESERVED_WIDTH}px))`

export const SidePanelMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: SidePanelTab },
  StartedDrag: {},
  DraggedEdge: { width: Schema.Int },
  EndedDrag: {},
  EnteredEdge: {},
  LeftPanel: {},
  FinishedClosing: {},
})
export type SidePanelMessage = typeof SidePanelMessage.Type

export const SidePanelEvents = UiSchema.TaggedEnum({
  SelectedTab: { tab: SidePanelTab },
  Resized: { width: Schema.Int },
  /** The pointer is at the window's right edge, where the closed panel waits. */
  EnteredEdge: {},
  /** The pointer held the closed panel out, and is now elsewhere in the window. */
  Left: {},
  /** The panel has slid out, and what it showed is gone from the page. */
  Closed: {},
})
export type SidePanelEvents = typeof SidePanelEvents.Type
