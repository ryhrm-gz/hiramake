import { Schema } from "effect"

export const DIFF_TAB_KEY = "diff"

/** A tab in a worktree: an open thread, a composer that starts one, or the git diff view. */
export const Tab = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("NewThread", { id: Schema.String }),
  Schema.TaggedStruct("Diff", {}),
])
export type Tab = typeof Tab.Type

export const WorktreeTabs = Schema.Struct({
  items: Schema.Array(Tab),
  active: Schema.NullOr(Schema.String),
})
export type WorktreeTabs = typeof WorktreeTabs.Type

export type TabsByWorktree = { readonly [path: string]: WorktreeTabs }

export const tabKey = (tab: Tab): string => {
  switch (tab._tag) {
    case "Thread":
      return tab.threadId
    case "NewThread":
      return tab.id
    case "Diff":
      return DIFF_TAB_KEY
  }
}

/** The composer a worktree shows before any tab is opened in it. */
export const autoTabId = (path: string): string => `auto:${path}`

/** A worktree with no tabs shows one new-thread tab, so every worktree opens to something. */
export const effectiveTabs = (tabs: TabsByWorktree, path: string): WorktreeTabs => {
  const stored = tabs[path]
  if (stored !== undefined && stored.items.length > 0) return stored
  return { items: [{ _tag: "NewThread", id: autoTabId(path) }], active: autoTabId(path) }
}

export const activeTabOf = (tabs: WorktreeTabs): Tab | undefined =>
  tabs.items.find((tab) => tabKey(tab) === tabs.active) ?? tabs.items[0]

export const setTabs = (tabs: TabsByWorktree, path: string, next: WorktreeTabs): TabsByWorktree => ({
  ...tabs,
  [path]: next,
})

/** Stores the shown worktree's tabs, so a composer's draft outlives switching away from it. */
export const materialize = (tabs: TabsByWorktree, path: string | null): TabsByWorktree =>
  path === null || (tabs[path]?.items.length ?? 0) > 0 ? tabs : setTabs(tabs, path, effectiveTabs(tabs, path))
