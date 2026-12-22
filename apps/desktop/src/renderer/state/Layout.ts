import { Schema } from "effect";

export const SidePanelTab = Schema.Literals(["changes", "files", "history"]);
export type SidePanelTab = typeof SidePanelTab.Type;

/**
 * How the app's parts are laid out in the window, which is kept for the next start. The window's own place and
 * size are Electron's to keep (`windowStatePersistence` in `src/main/index.ts`).
 */
export const Layout = Schema.Struct({
  sidebarOpen: Schema.Boolean,
  collapsedProjects: Schema.Array(Schema.String),
  sidePanelOpen: Schema.Boolean,
  sidePanelTab: SidePanelTab,
  sidePanelWidth: Schema.Int,
  /** The worktrees whose terminal drawer is open. */
  terminalDrawers: Schema.Array(Schema.String),
  terminalHeight: Schema.Int,
});
export type Layout = typeof Layout.Type;

export const defaultLayout: Layout = {
  sidebarOpen: true,
  collapsedProjects: [],
  sidePanelOpen: false,
  sidePanelTab: "files",
  sidePanelWidth: 640,
  terminalDrawers: [],
  terminalHeight: 280,
};
