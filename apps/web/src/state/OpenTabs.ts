import { Schema } from "effect";

/** A tab in a worktree: an open thread, or a composer that starts one. */
export const Tab = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("NewThread", { id: Schema.String }),
]);
export type Tab = typeof Tab.Type;

export const WorktreeTabs = Schema.Struct({
  items: Schema.Array(Tab),
  active: Schema.NullOr(Schema.String),
});
export type WorktreeTabs = typeof WorktreeTabs.Type;

/** What is kept for the next start: each worktree's tabs in their order, without the composers' drafts. */
export const OpenTabs = Schema.Struct({
  tabs: Schema.Record(Schema.String, WorktreeTabs),
  /** Goes on counting, so a new composer never takes the id of a saved one. */
  nextTabId: Schema.Int,
  /**
   * How the threads' tabs and those of the full side panel are mixed in each worktree, by their keys. It is there once
   * the user has moved one in that bar (`fullTabOrder`).
   */
  fullTabOrders: Schema.Record(Schema.String, Schema.Array(Schema.String)),
});
export type OpenTabs = typeof OpenTabs.Type;

export const noOpenTabs: OpenTabs = { tabs: {}, nextTabId: 1, fullTabOrders: {} };
