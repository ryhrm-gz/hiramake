import type { OpenTabs, Tab, WorktreeTabs } from "../../../state/OpenTabs";

type TabsByWorktree = OpenTabs["tabs"];

export const tabKey = (tab: Tab): string => (tab._tag === "Thread" ? tab.threadId : tab.id);

/** The composer a worktree shows before any tab is opened in it. */
export const autoTabId = (path: string): string => `auto:${path}`;

/** A worktree with no tabs shows one new-thread tab, so every worktree opens to something. */
export const effectiveTabs = (tabs: TabsByWorktree, path: string): WorktreeTabs => {
  const stored = tabs[path];
  if (stored !== undefined && stored.items.length > 0) return stored;
  return { items: [{ _tag: "NewThread", id: autoTabId(path) }], active: autoTabId(path) };
};

export const activeTabOf = (tabs: WorktreeTabs): Tab | undefined =>
  tabs.items.find((tab) => tabKey(tab) === tabs.active) ?? tabs.items[0];

export const setTabs = (tabs: TabsByWorktree, path: string, next: WorktreeTabs): TabsByWorktree => ({
  ...tabs,
  [path]: next,
});

/** `tabs` without the one at `key`. If it was the one shown, its neighbour is now. */
export const removeTab = (tabs: WorktreeTabs, key: string): WorktreeTabs => {
  const index = tabs.items.findIndex((tab) => tabKey(tab) === key);
  if (index < 0) return tabs;
  const items = tabs.items.filter((_, i) => i !== index);
  const neighbor = items[Math.min(index, items.length - 1)];
  if (neighbor === undefined) return { items, active: null };
  return { items, active: tabs.active === key || tabs.active === null ? tabKey(neighbor) : tabs.active };
};

/** `tabs` without those of threads that `exists` says are gone, or the same `tabs` if there are none. */
export const withoutLostThreads = (tabs: TabsByWorktree, exists: (threadId: string) => boolean): TabsByWorktree => {
  const lost = Object.entries(tabs).flatMap(([path, { items }]) =>
    items.flatMap((tab) => (tab._tag === "Thread" && !exists(tab.threadId) ? [{ path, key: tab.threadId }] : [])),
  );
  return lost.reduce((kept, { path, key }) => setTabs(kept, path, removeTab(kept[path]!, key)), tabs);
};

/**
 * The worktree's tabs with the thread's shown, opened if it isn't yet. It takes the place of the composer the worktree
 * shows before any tab is stored for it.
 */
export const openThreadTab = (tabs: TabsByWorktree, path: string, threadId: string): TabsByWorktree => {
  const items = tabs[path]?.items ?? [];
  const open = items.some((tab) => tabKey(tab) === threadId);
  return setTabs(tabs, path, {
    items: open ? items : [...items, { _tag: "Thread", threadId }],
    active: threadId,
  });
};

/**
 * `tabs` with a tab for each of `threadIds`, and the first of them shown, if the user has opened none in the worktree:
 * an agent can start a thread there (`hrmk`). The composer the worktree shows by itself stays, with its draft.
 */
export const openFirstTabs = (tabs: TabsByWorktree, path: string, threadIds: ReadonlyArray<string>): TabsByWorktree => {
  const items = tabs[path]?.items ?? [];
  const [active] = threadIds;
  if (active === undefined || items.some((tab) => tabKey(tab) !== autoTabId(path))) return tabs;
  return setTabs(tabs, path, {
    items: [...items, ...threadIds.map((threadId) => ({ _tag: "Thread" as const, threadId }))],
    active,
  });
};

/** `tabs` with `next` in the place of the one at `key`, and shown. */
export const replaceTab = (tabs: WorktreeTabs, key: string, next: Tab): WorktreeTabs => ({
  items: tabs.items.map((tab) => (tabKey(tab) === key ? next : tab)),
  active: tabKey(next),
});

/** `items` with the one at `from` taken out and put back at `to`. */
export const moveItem = <A>(items: ReadonlyArray<A>, from: number, to: number): ReadonlyArray<A> => {
  const moved = [...items];
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
};

/**
 * The keys of the bar that has the threads' tabs and those of the full side panel. `kept` says in which places the
 * threads are and in which the panel's tabs, and each of the two has its own order there. New ones come last.
 */
export const fullTabOrder = (
  kept: ReadonlyArray<string> | undefined,
  threads: ReadonlyArray<string>,
  panelTabs: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const threadsLeft = [...threads];
  const panelLeft = [...panelTabs];
  const placed = (kept ?? []).flatMap((key) => {
    if (threads.includes(key)) return threadsLeft.splice(0, 1);
    return panelTabs.includes(key) ? panelLeft.splice(0, 1) : [];
  });
  return [...placed, ...threadsLeft, ...panelLeft];
};

/** `orders` with `keys` in the place of the tab at `key`: none once it is closed. */
export const replaceInOrder = (
  orders: OpenTabs["fullTabOrders"],
  path: string,
  key: string,
  keys: ReadonlyArray<string>,
): OpenTabs["fullTabOrders"] => {
  const order = orders[path];
  if (order === undefined || !order.includes(key)) return orders;
  return { ...orders, [path]: order.flatMap((item) => (item === key ? keys : [item])) };
};

/** Stores the shown worktree's tabs, so a composer's draft outlives switching away from it. */
export const materialize = (tabs: TabsByWorktree, path: string | null): TabsByWorktree =>
  path === null || (tabs[path]?.items.length ?? 0) > 0 ? tabs : setTabs(tabs, path, effectiveTabs(tabs, path));
