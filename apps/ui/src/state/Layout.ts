import { Schema } from "effect";
import { SidePanelTabs } from "@hiramake/protocol/window";

/**
 * How the page's parts are laid out, which is kept for the next start. The window keeps its sidebar's width itself, and
 * whether it is open.
 */
export const Layout = Schema.Struct({
  collapsedProjects: Schema.Array(Schema.String),
  sidePanelOpen: Schema.Boolean,
  /** The open side panel takes the whole pane, and its tabs stand in one bar with the threads'. */
  sidePanelFull: Schema.Boolean,
  sidePanelWidth: Schema.Int,
  /** Each worktree's tabs in the side panel, by its folder. */
  sidePanelTabs: Schema.Record(Schema.String, SidePanelTabs),
  /** The number in the next terminal's id. */
  nextTerminal: Schema.Int,
});
export type Layout = typeof Layout.Type;

export const defaultLayout: Layout = {
  collapsedProjects: [],
  sidePanelOpen: false,
  sidePanelFull: false,
  sidePanelWidth: 640,
  sidePanelTabs: {},
  nextTerminal: 1,
};
