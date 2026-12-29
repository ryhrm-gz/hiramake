import { Schema } from "effect";
import { ToolTab } from "@hiramake/protocol/window";

/** A tab in a worktree or a project: an open thread, a composer that starts one, or something of the place itself. */
export const Tab = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("NewThread", { id: Schema.String }),
  Schema.TaggedStruct("Tool", { tool: ToolTab }),
]);
export type Tab = typeof Tab.Type;

/** Some of a worktree's tabs, of which one is shown. Only without any is none of them active. */
export const Pane = Schema.TaggedStruct("Pane", {
  id: Schema.String,
  tabs: Schema.Array(Tab),
  active: Schema.NullOr(Schema.String),
});
export type Pane = typeof Pane.Type;

/** Panes side by side (`row`) or one above the other (`column`). `size` is a part's share of their room. */
export interface PaneSplit {
  readonly _tag: "Split";
  readonly direction: "row" | "column";
  readonly parts: ReadonlyArray<{ readonly size: number; readonly node: PaneNode }>;
}

export type PaneNode = Pane | PaneSplit;

const PaneSplit = Schema.TaggedStruct("Split", {
  direction: Schema.Literals(["row", "column"]),
  parts: Schema.Array(
    Schema.Struct({ size: Schema.Finite, node: Schema.suspend((): Schema.Codec<PaneNode> => PaneNode) }),
  ),
});

export const PaneNode: Schema.Codec<PaneNode> = Schema.Union([Pane, PaneSplit]);

/** How a worktree's tabs are laid out. */
export const WorktreePanes = Schema.Struct({
  root: PaneNode,
  /** The pane the user is in. */
  focused: Schema.String,
  /**
   * The key of the thread's tab, or the composer's, that the user was last in. What comes from elsewhere, as a comment on
   * a diff, is written there.
   */
  lastThread: Schema.NullOr(Schema.String),
});
export type WorktreePanes = typeof WorktreePanes.Type;

/** What is kept for the next start: each worktree's tabs in their panes, without the composers' drafts. */
export const OpenTabs = Schema.Struct({
  panes: Schema.Record(Schema.String, WorktreePanes),
  /** Goes on counting, so a new composer never takes the id of a saved one. */
  nextTabId: Schema.Int,
  /** As `nextTabId`, for the panes and for the terminals (`TerminalTab`). */
  nextPaneId: Schema.Int,
  nextTerminal: Schema.Int,
});
export type OpenTabs = typeof OpenTabs.Type;

export const noOpenTabs: OpenTabs = { panes: {}, nextTabId: 1, nextPaneId: 1, nextTerminal: 1 };
