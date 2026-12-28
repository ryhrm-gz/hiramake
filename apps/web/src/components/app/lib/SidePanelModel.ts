import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import historySvg from "../../icon/svg/history.svg" with { type: "text" };
import folderSvg from "../../icon/svg/folder.svg" with { type: "text" };
import changesSvg from "../../icon/svg/file-diff.svg" with { type: "text" };
import resourcesSvg from "../../icon/svg/pulse.svg" with { type: "text" };
import pullRequestSvg from "../../icon/svg/git-pull-request.svg" with { type: "text" };
import playSvg from "../../icon/svg/play.svg" with { type: "text" };
import terminalSvg from "../../icon/svg/terminal.svg" with { type: "text" };
import {
  MAX_SIDEBAR_WIDTH,
  MIN_PANE_WIDTH,
  SidePanelAction,
  SidePanelTab,
  type SidePanelTabs,
  type TerminalTab,
} from "@hiramake/protocol/window";
import type { Layout } from "../../../state/Layout";
import { defineIcon } from "../../icon/Icon";

export type SidePanelKind = Exclude<SidePanelTab, TerminalTab> | "terminal";

/**
 * What can be opened in the panel, in the order the launcher lists it, as does the toolbar's menu. A terminal is a new
 * one each time.
 */
export const sidePanelKinds: ReadonlyArray<{
  readonly value: SidePanelKind;
  readonly label: string;
  readonly icon: ReturnType<typeof defineIcon>;
}> = [
  { value: "changes", label: "変更", icon: defineIcon(changesSvg) },
  { value: "pullRequest", label: "プルリクエスト", icon: defineIcon(pullRequestSvg) },
  { value: "files", label: "ファイル", icon: defineIcon(folderSvg) },
  { value: "history", label: "履歴", icon: defineIcon(historySvg) },
  { value: "run", label: "実行", icon: defineIcon(playSvg) },
  { value: "resources", label: "リソース", icon: defineIcon(resourcesSvg) },
  { value: "terminal", label: "ターミナル", icon: defineIcon(terminalSvg) },
];

type TabsByWorktree = Layout["sidePanelTabs"];

const noPanelTabs: SidePanelTabs = { items: [], active: null };

export const panelTabsOf = (tabs: TabsByWorktree, path: string): SidePanelTabs => tabs[path] ?? noPanelTabs;

/** The worktree's panel with the tab shown, opened after the others if it isn't yet. */
export const openPanelTab = (tabs: TabsByWorktree, path: string, tab: SidePanelTab): TabsByWorktree => {
  const { items } = panelTabsOf(tabs, path);
  return { ...tabs, [path]: { items: items.includes(tab) ? items : [...items, tab], active: tab } };
};

/** The worktree's panel without the tab. If it was the one shown, its neighbour is now. */
export const closePanelTab = (tabs: TabsByWorktree, path: string, tab: SidePanelTab): TabsByWorktree => {
  const before = panelTabsOf(tabs, path);
  const index = before.items.indexOf(tab);
  if (index < 0) return tabs;
  const items = before.items.filter((item) => item !== tab);
  const active = before.active === tab ? (items[Math.min(index, items.length - 1)] ?? null) : before.active;
  return { ...tabs, [path]: { items, active } };
};

/** What the sidebar and the narrowest chat area take, which the panel never grows into. */
export const RESERVED_WIDTH = MAX_SIDEBAR_WIDTH + MIN_PANE_WIDTH;

/** The panel's width as CSS: the one asked for, as far as the window has room, all of which the page is as wide as. */
export const sidePanelWidthCss = (width: number): string =>
  `max(${MIN_PANE_WIDTH}px, min(${width}px, 100vw - ${RESERVED_WIDTH}px))`;

export const SidePanelMessage = UiSchema.TaggedEnum({
  Acted: { action: SidePanelAction },
  StartedDrag: {},
  DraggedEdge: { width: Schema.Int },
  EndedDrag: {},
  FinishedClosing: {},
});
export type SidePanelMessage = typeof SidePanelMessage.Type;

export const SidePanelEvents = UiSchema.TaggedEnum({
  ClickedNewTerminal: {},
  /** `null` is the launcher, here and in `ClosedTab`. */
  SelectedTab: { tab: Schema.NullOr(SidePanelTab) },
  ClosedTab: { tab: Schema.NullOr(SidePanelTab) },
  Resized: { width: Schema.Int },
  /** The edge was let go, so the panel keeps the width it was last given. */
  FinishedResizing: {},
  /** The panel has slid out, and what it showed is gone from the page. */
  Closed: {},
});
