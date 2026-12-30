import { type Language } from "@hiramake/i18n";
import { FileTab, type PaneSide, ProjectToolKind, type ToolTab } from "@hiramake/protocol/window";
import { Schema } from "effect";
import { currentLanguage, t } from "../../../services/AppLanguage";
import { onPhone } from "../../../services/device";
import type { OpenTabs, Pane, PaneNode, Tab, WorktreePanes } from "../../../state/OpenTabs";
import { splitPath } from "../../files/lib/fileTree";

export type PanesByWorktree = OpenTabs["panes"];

const isFileTab = Schema.is(FileTab);

/** The tab of a thread, or of a composer that starts one. */
export type ThreadTab = Exclude<Tab, { readonly _tag: "Tool" }>;

export const tabKey = (tab: Tab): string => {
  switch (tab._tag) {
    case "Thread":
      return tab.threadId;
    case "NewThread":
      return tab.id;
    case "Tool":
      return tab.tool;
  }
};

/** The composer a worktree shows before any tab is opened in it. */
export const autoTabId = (path: string): string => `auto:${path}`;

/** The pane a worktree has before any other is made. */
export const FIRST_PANE = "pane-0";

/** The narrowest and the lowest that dragging an edge makes a pane. */
export const MIN_PANE_WIDTH = 240;
export const MIN_PANE_HEIGHT = 160;

/** The pane of a project's threads, memos and settings before the user makes any other. */
const PROJECT_PANE = "pane-project";

/** A project before its tabs are touched: its lead, and beside it what the project has, or on a phone behind it. */
const projectPanes = (leadId: string, phone: boolean): WorktreePanes => {
  const lead: Tab = { _tag: "Thread", threadId: leadId };
  const tools = ProjectToolKind.literals.map((tool): Tab => ({ _tag: "Tool", tool }));
  return {
    root: phone
      ? { _tag: "Pane", id: FIRST_PANE, tabs: [lead, ...tools], active: leadId }
      : {
          _tag: "Split",
          direction: "row",
          parts: [
            { size: 0.6, node: { _tag: "Pane", id: FIRST_PANE, tabs: [lead], active: leadId } },
            { size: 0.4, node: { _tag: "Pane", id: PROJECT_PANE, tabs: tools, active: "projectThreads" } },
          ],
        },
    focused: FIRST_PANE,
    lastThread: leadId,
  };
};

/**
 * The panes at `path`. A worktree whose tabs were never touched shows one composer, so every worktree opens to
 * something, and a project (`leadId`) its lead.
 */
export const effectivePanes = (
  panes: PanesByWorktree,
  path: string,
  leadId: string | null,
  phone = onPhone(),
): WorktreePanes =>
  panes[path] ??
  (leadId !== null
    ? projectPanes(leadId, phone)
    : {
        root: {
          _tag: "Pane",
          id: FIRST_PANE,
          tabs: [{ _tag: "NewThread", id: autoTabId(path) }],
          active: autoTabId(path),
        },
        focused: FIRST_PANE,
        lastThread: autoTabId(path),
      });

export const setPanes = (panes: PanesByWorktree, path: string, next: WorktreePanes): PanesByWorktree => ({
  ...panes,
  [path]: next,
});

/** Stores the shown place's tabs, so a composer's draft outlives switching away from it. */
export const materialize = (panes: PanesByWorktree, path: string | null, leadId: string | null): PanesByWorktree =>
  path === null || panes[path] !== undefined ? panes : setPanes(panes, path, effectivePanes(panes, path, leadId));

/** All panes under `node`, from the left and from the top. */
export const panesOf = (node: PaneNode): ReadonlyArray<Pane> =>
  node._tag === "Pane" ? [node] : node.parts.flatMap((part) => panesOf(part.node));

export const activeTabOf = (pane: Pane): Tab | undefined =>
  pane.tabs.find((tab) => tabKey(tab) === pane.active) ?? pane.tabs[0];

export const paneOfTab = (layout: WorktreePanes, key: string): Pane | undefined =>
  panesOf(layout.root).find((pane) => pane.tabs.some((tab) => tabKey(tab) === key));

const tabAt = (layout: WorktreePanes, key: string | null): Tab | undefined =>
  panesOf(layout.root)
    .flatMap((pane) => pane.tabs)
    .find((tab) => tabKey(tab) === key);

/** The pane the user is in. */
export const focusedPane = (layout: WorktreePanes): Pane => {
  const panes = panesOf(layout.root);
  return panes.find((pane) => pane.id === layout.focused) ?? panes[0]!;
};

/** The tabs that are on screen, one of each pane. */
export const shownTabs = (layout: WorktreePanes): ReadonlyArray<Tab> =>
  panesOf(layout.root).flatMap((pane) => activeTabOf(pane) ?? []);

/**
 * The thread's tab, or the composer's, that what comes from elsewhere is written in: the one the user is in, or was in
 * last. Null where no thread is open.
 */
export const threadTabOf = (layout: WorktreePanes): ThreadTab | null => {
  const threads = panesOf(layout.root)
    .flatMap((pane) => pane.tabs)
    .filter((tab) => tab._tag !== "Tool");
  return threads.find((tab) => tabKey(tab) === layout.lastThread) ?? threads[0] ?? null;
};

const mapPanes = (node: PaneNode, change: (pane: Pane) => Pane): PaneNode =>
  node._tag === "Pane"
    ? change(node)
    : { ...node, parts: node.parts.map((part) => ({ size: part.size, node: mapPanes(part.node, change) })) };

const changePane = (node: PaneNode, id: string, change: (pane: Pane) => Pane): PaneNode =>
  mapPanes(node, (pane) => (pane.id === id ? change(pane) : pane));

/**
 * `node` without the panes that have no tabs. A split left with one part gives its room to that part, and one inside
 * another of the same direction becomes parts of it. Null if nothing is left.
 */
const tidied = (node: PaneNode): PaneNode | null => {
  if (node._tag === "Pane") return node.tabs.length === 0 ? null : node;
  const parts = node.parts.flatMap((part) => {
    const kept = tidied(part.node);
    if (kept === null) return [];
    if (kept._tag === "Pane" || kept.direction !== node.direction) return [{ size: part.size, node: kept }];
    const whole = kept.parts.reduce((sum, inner) => sum + inner.size, 0);
    return kept.parts.map((inner) => ({ size: (part.size * inner.size) / whole, node: inner.node }));
  });
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0]!.node : { ...node, parts };
};

/** `node` with `added` at a side of the pane `id`, which gives half its room to it. */
const splitAt = (node: PaneNode, id: string, side: PaneSide, added: Pane): PaneNode => {
  const direction = side === "left" || side === "right" ? "row" : "column";
  const pair = (size: number, pane: Pane) => {
    const parts = [
      { size, node: pane },
      { size, node: added },
    ];
    return side === "left" || side === "top" ? parts.toReversed() : parts;
  };
  if (node._tag === "Pane") return node.id === id ? { _tag: "Split", direction, parts: pair(1, node) } : node;
  return {
    ...node,
    parts: node.parts.flatMap((part) =>
      node.direction === direction && part.node._tag === "Pane" && part.node.id === id
        ? pair(part.size / 2, part.node)
        : [{ size: part.size, node: splitAt(part.node, id, side, added) }],
    ),
  };
};

/**
 * `layout` as it is kept: the user is in a pane that is there, and `lastThread` is the thread or composer they are in,
 * or were in last.
 */
const settled = (layout: WorktreePanes): WorktreePanes => {
  const panes = panesOf(layout.root);
  const focused =
    panes.find((pane) => pane.id === layout.focused) ??
    panes.find((pane) => pane.tabs.some((tab) => tabKey(tab) === layout.lastThread)) ??
    panes[0]!;
  const active = activeTabOf(focused);
  const last = tabAt(layout, layout.lastThread);
  return {
    root: layout.root,
    focused: focused.id,
    lastThread:
      active !== undefined && active._tag !== "Tool"
        ? tabKey(active)
        : last !== undefined && last._tag !== "Tool"
          ? layout.lastThread
          : null,
  };
};

/** `layout` with another root, or null if that has no tabs. */
const withRoot = (layout: WorktreePanes, root: PaneNode, focused = layout.focused): WorktreePanes | null => {
  const tidy = tidied(root);
  return tidy === null ? null : settled({ ...layout, root: tidy, focused });
};

/** The user goes on in the pane. */
export const focusPane = (layout: WorktreePanes, id: string): WorktreePanes =>
  layout.focused === id ? layout : settled({ ...layout, focused: id });

/** `layout` with the tab shown in its pane, where the user then is. */
export const selectTab = (layout: WorktreePanes, key: string): WorktreePanes => {
  const pane = paneOfTab(layout, key);
  if (pane === undefined) return layout;
  return settled({
    ...layout,
    root: changePane(layout.root, pane.id, (pane) => ({ ...pane, active: key })),
    focused: pane.id,
  });
};

/** `layout` with `tab` after the others of the pane, and shown. */
export const addTab = (layout: WorktreePanes, paneId: string, tab: Tab): WorktreePanes =>
  settled({
    ...layout,
    root: changePane(layout.root, paneId, (pane) => ({ ...pane, tabs: [...pane.tabs, tab], active: tabKey(tab) })),
    focused: paneId,
  });

/** `pane` without the tab at `key`. If it was the one shown, its neighbour is now. */
const withoutTab = (pane: Pane, key: string): Pane => {
  const index = pane.tabs.findIndex((tab) => tabKey(tab) === key);
  if (index < 0) return pane;
  const tabs = pane.tabs.filter((_, i) => i !== index);
  const neighbor = tabs[Math.min(index, tabs.length - 1)];
  if (neighbor === undefined) return { ...pane, tabs, active: null };
  return { ...pane, tabs, active: pane.active === key || pane.active === null ? tabKey(neighbor) : pane.active };
};

/** `layout` without the tab at `key`, and without its pane if that was its last one. Null once no tab is left. */
export const closeTab = (layout: WorktreePanes, key: string): WorktreePanes | null =>
  withRoot(
    layout,
    mapPanes(layout.root, (pane) => withoutTab(pane, key)),
  );

/**
 * `layout` with `next` in the place of the tab at `key`. If that one was shown, or the last one written in, `shown`
 * is now.
 */
export const replaceTab = (
  layout: WorktreePanes,
  key: string,
  next: ReadonlyArray<Tab>,
  shown: string,
): WorktreePanes =>
  settled({
    ...layout,
    root: mapPanes(layout.root, (pane) =>
      pane.tabs.some((tab) => tabKey(tab) === key)
        ? {
            ...pane,
            tabs: pane.tabs.flatMap((tab) => (tabKey(tab) === key ? next : [tab])),
            active: pane.active === key ? shown : pane.active,
          }
        : pane,
    ),
    lastThread: layout.lastThread === key ? shown : layout.lastThread,
  });

/** `items` with the one at `from` taken out and put back at `to`. */
export const moveItem = <A>(items: ReadonlyArray<A>, from: number, to: number): ReadonlyArray<A> => {
  const moved = [...items];
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
};

/** `layout` with the tab at `key` as the `to`th of its pane. */
export const moveTab = (layout: WorktreePanes, key: string, to: number): WorktreePanes => ({
  ...layout,
  root: mapPanes(layout.root, (pane) => {
    const from = pane.tabs.findIndex((tab) => tabKey(tab) === key);
    return from < 0 || to < 0 || to >= pane.tabs.length ? pane : { ...pane, tabs: moveItem(pane.tabs, from, to) };
  }),
});

/**
 * `layout` with the tab at `key` dropped on the pane `paneId`: after its tabs, or at a `side` of it in a pane of its
 * own, which gets the id `newPaneId`. The same `layout` if that changes nothing.
 */
export const dropTab = (
  layout: WorktreePanes,
  key: string,
  paneId: string,
  side: PaneSide | null,
  newPaneId: string,
): WorktreePanes => {
  const from = paneOfTab(layout, key);
  const tab = tabAt(layout, key);
  const onto = panesOf(layout.root).find((pane) => pane.id === paneId);
  if (from === undefined || tab === undefined || onto === undefined) return layout;
  if (from.id === paneId && (side === null || from.tabs.length === 1)) return layout;
  const taken = mapPanes(layout.root, (pane) => (pane.id === from.id ? withoutTab(pane, key) : pane));
  const root =
    side === null
      ? changePane(taken, paneId, (pane) => ({ ...pane, tabs: [...pane.tabs, tab], active: key }))
      : splitAt(taken, paneId, side, { _tag: "Pane", id: newPaneId, tabs: [tab], active: key });
  return withRoot(layout, root, side === null ? paneId : newPaneId) ?? layout;
};

/** The edge between two parts of a split, by which the user gives room of the one to the other. */
export interface PaneEdge {
  /** The split, by the index of each part on the way to it. */
  readonly path: ReadonlyArray<number>;
  /** That of the part before the edge. */
  readonly index: number;
  readonly direction: "row" | "column";
  /** Where the two parts begin and end, and the edge between them, along `direction` as shares of all the panes' room. */
  readonly from: number;
  readonly at: number;
  readonly to: number;
  /** The split's room across `direction`. */
  readonly start: number;
  readonly length: number;
}

/** Where something is, as shares of all the panes' room. */
export interface PaneRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const whole: PaneRect = { x: 0, y: 0, width: 1, height: 1 };

const partRects = (node: Extract<PaneNode, { readonly _tag: "Split" }>, rect: PaneRect): ReadonlyArray<PaneRect> => {
  const sum = node.parts.reduce((total, part) => total + part.size, 0);
  let passed = 0;
  return node.parts.map((part) => {
    const share = part.size / sum;
    const start = passed;
    passed += share;
    return node.direction === "row"
      ? { ...rect, x: rect.x + rect.width * start, width: rect.width * share }
      : { ...rect, y: rect.y + rect.height * start, height: rect.height * share };
  });
};

const rectsIn = (node: PaneNode, rect: PaneRect): ReadonlyArray<{ readonly pane: Pane; readonly rect: PaneRect }> => {
  if (node._tag === "Pane") return [{ pane: node, rect }];
  const rects = partRects(node, rect);
  return node.parts.flatMap((part, index) => rectsIn(part.node, rects[index]!));
};

/** Where each pane is. */
export const paneRects = (layout: WorktreePanes): ReadonlyArray<{ readonly pane: Pane; readonly rect: PaneRect }> =>
  rectsIn(layout.root, whole);

const edgesIn = (node: PaneNode, rect: PaneRect, path: ReadonlyArray<number>): ReadonlyArray<PaneEdge> => {
  if (node._tag === "Pane") return [];
  const rects = partRects(node, rect);
  const isRow = node.direction === "row";
  const own = rects.slice(1).map((after, index): PaneEdge => {
    const before = rects[index]!;
    return {
      path,
      index,
      direction: node.direction,
      from: isRow ? before.x : before.y,
      at: isRow ? after.x : after.y,
      to: isRow ? after.x + after.width : after.y + after.height,
      start: isRow ? rect.y : rect.x,
      length: isRow ? rect.height : rect.width,
    };
  });
  return [...own, ...node.parts.flatMap((part, index) => edgesIn(part.node, rects[index]!, [...path, index]))];
};

/** The edges between the panes. */
export const paneEdges = (layout: WorktreePanes): ReadonlyArray<PaneEdge> => edgesIn(layout.root, whole, []);

const resized = (node: PaneNode, path: ReadonlyArray<number>, index: number, share: number): PaneNode => {
  if (node._tag === "Pane") return node;
  const [next, ...rest] = path;
  if (next !== undefined) {
    return {
      ...node,
      parts: node.parts.map((part, i) =>
        i === next ? { ...part, node: resized(part.node, rest, index, share) } : part,
      ),
    };
  }
  const before = node.parts[index];
  const after = node.parts[index + 1];
  if (before === undefined || after === undefined) return node;
  const both = before.size + after.size;
  return {
    ...node,
    parts: node.parts.map((part, i) =>
      i === index ? { ...part, size: both * share } : i === index + 1 ? { ...part, size: both * (1 - share) } : part,
    ),
  };
};

/** `layout` with the part before the edge taking `share` of the room that it and the one after it have. */
export const resizeAt = (
  layout: WorktreePanes,
  edge: Pick<PaneEdge, "path" | "index">,
  share: number,
): WorktreePanes => ({ ...layout, root: resized(layout.root, edge.path, edge.index, share) });

/**
 * `layout` with the thread's tab shown, opened if it isn't yet: where the user last was in a thread, or else where
 * they are.
 */
export const openThread = (layout: WorktreePanes, threadId: string): WorktreePanes => {
  if (paneOfTab(layout, threadId) !== undefined) return selectTab(layout, threadId);
  const last = threadTabOf(layout);
  const pane = (last === null ? undefined : paneOfTab(layout, tabKey(last))) ?? focusedPane(layout);
  return addTab(layout, pane.id, { _tag: "Thread", threadId });
};

/**
 * The worktree's tabs with the thread's shown. It takes the place of the composer the worktree shows before any tab
 * is stored for it. One that is stored stays, as something may be written in it. In a project (`leadId`) the only
 * thread is its lead's.
 */
export const openThreadIn = (
  panes: PanesByWorktree,
  path: string,
  leadId: string | null,
  threadId: string,
): PanesByWorktree => {
  const stored = leadId === null ? panes[path] : effectivePanes(panes, path, leadId);
  return setPanes(
    panes,
    path,
    stored === undefined
      ? {
          root: { _tag: "Pane", id: FIRST_PANE, tabs: [{ _tag: "Thread", threadId }], active: threadId },
          focused: FIRST_PANE,
          lastThread: threadId,
        }
      : openThread(stored, threadId),
  );
};

/**
 * `panes` with a tab for each of `threadIds`, and the first of them shown, if the user has opened none in the worktree:
 * an agent can start a thread there (`hrmk`). The composer the worktree shows by itself stays, with its draft.
 */
export const openFirstTabs = (
  panes: PanesByWorktree,
  path: string,
  threadIds: ReadonlyArray<string>,
): PanesByWorktree => {
  const layout = effectivePanes(panes, path, null);
  const [first] = threadIds;
  const { root } = layout;
  if (first === undefined || root._tag !== "Pane" || root.tabs.some((tab) => tabKey(tab) !== autoTabId(path))) {
    return panes;
  }
  const tabs = threadIds.map((threadId): Tab => ({ _tag: "Thread", threadId }));
  return setPanes(panes, path, settled({ ...layout, root: { ...root, tabs: [...root.tabs, ...tabs], active: first } }));
};

/**
 * `layout` with the tool's tab shown, opened if it isn't yet: among the tabs of a pane that shows a tool already, for a
 * file one that shows a file if there is any, or else in a pane of its own, with the id `newPaneId`, right of the one
 * the user is in. With `focus` the user is in it then. A phone has only one pane, so there it is always in that.
 */
export const showTool = (
  layout: WorktreePanes,
  tool: ToolTab,
  newPaneId: string,
  { focus, phone = onPhone() }: { readonly focus: boolean; readonly phone?: boolean },
): WorktreePanes => {
  const tab: Tab = { _tag: "Tool", tool };
  const panes = panesOf(layout.root);
  const here = focusedPane(layout);
  const showsTool = (pane: Pane) => activeTabOf(pane)?._tag === "Tool";
  const showsFile = (pane: Pane) => {
    const active = activeTabOf(pane);
    return active?._tag === "Tool" && isFileTab(active.tool);
  };
  const findPane = (shows: (pane: Pane) => boolean) => (shows(here) ? here : panes.find(shows));
  // A file takes no other tool's place while one is shown, as the list of files that it was picked in.
  const pane =
    paneOfTab(layout, tool) ??
    (isFileTab(tool) ? findPane(showsFile) : undefined) ??
    findPane(showsTool) ??
    (phone ? here : undefined);
  const root =
    pane === undefined
      ? splitAt(layout.root, here.id, "right", { _tag: "Pane", id: newPaneId, tabs: [tab], active: tool })
      : changePane(layout.root, pane.id, (pane) => ({
          ...pane,
          tabs: pane.tabs.some((item) => tabKey(item) === tool) ? pane.tabs : [...pane.tabs, tab],
          active: tool,
        }));
  return settled({ ...layout, root, focused: focus ? (pane?.id ?? newPaneId) : layout.focused });
};

/** `panes` without the tab at `key`, in whatever worktree it is. One that is left without tabs shows its composer. */
export const closeEverywhere = (panes: PanesByWorktree, key: string): PanesByWorktree =>
  Object.entries(panes).reduce((kept, [path, layout]) => {
    if (paneOfTab(layout, key) === undefined) return kept;
    const after = closeTab(layout, key);
    if (after !== null) return setPanes(kept, path, after);
    return Object.fromEntries(Object.entries(kept).filter(([other]) => other !== path));
  }, panes);

/** `panes` without the tabs of threads that `exists` says are gone, or the same `panes` if there are none. */
export const withoutLostThreads = (panes: PanesByWorktree, exists: (threadId: string) => boolean): PanesByWorktree =>
  Object.values(panes)
    .flatMap((layout) => panesOf(layout.root))
    .flatMap((pane) => pane.tabs)
    .flatMap((tab) => (tab._tag === "Thread" && !exists(tab.threadId) ? [tab.threadId] : []))
    .reduce(closeEverywhere, panes);

/** The worktree that has the tab at `key`, by its folder. */
export const worktreeOfTab = (panes: PanesByWorktree, key: string): string | undefined =>
  Object.entries(panes).find(([, layout]) => paneOfTab(layout, key) !== undefined)?.[0];

const TERMINAL = /^terminal-(\d+)$/;

/** The tools that are open in the worktree. */
export const openTools = (layout: WorktreePanes): ReadonlyArray<ToolTab> =>
  panesOf(layout.root)
    .flatMap((pane) => pane.tabs)
    .flatMap((tab) => (tab._tag === "Tool" ? [tab.tool] : []));

/** The path in the worktree of the file that the tab shows, or null for any other tool. */
export const filePathOf = (tool: ToolTab): string | null => (isFileTab(tool) ? tool.slice("file:".length) : null);

/** The name of the file, and where another of the same name is open, as many of its folders as tell the two apart. */
const fileTitle = (layout: WorktreePanes, file: string): string => {
  const { name, directory } = splitPath(file);
  const others = openTools(layout).flatMap((tool) => {
    const other = splitPath(filePathOf(tool) ?? "");
    return other.name === name && other.directory !== directory ? [`/${other.directory}`] : [];
  });
  if (others.length === 0 || directory === "") return name;
  const folders = directory.split("/");
  const ends = folders.map((_, index) => folders.slice(-index - 1).join("/"));
  // The name comes first, as a tab without room for its title cuts off its end.
  return `${name} – ${ends.find((end) => others.every((other) => !other.endsWith(`/${end}`))) ?? directory}`;
};

/**
 * What a tool's tab is called. The terminals are told apart by the order they were opened in, from the second on, so
 * a tab keeps its title wherever it is dragged.
 */
export const toolTitle = (layout: WorktreePanes, tool: ToolTab, language: Language = currentLanguage()): string => {
  const tr = t(language);
  const file = filePathOf(tool);
  if (file !== null) return fileTitle(layout, file);
  switch (tool) {
    case "changes":
      return tr("common.toolChanges");
    case "pullRequest":
      return tr("common.toolPullRequest");
    case "files":
      return tr("common.toolFiles");
    case "history":
      return tr("common.toolHistory");
    case "run":
      return tr("common.toolRun");
    case "projectThreads":
      return tr("common.toolProjectThreads");
    case "projectMemos":
      return tr("common.toolProjectMemos");
    case "projectSettings":
      return tr("common.toolProjectSettings");
    default: {
      const number = Number(TERMINAL.exec(tool)?.[1]);
      const earlier = openTools(layout).filter((other) => Number(TERMINAL.exec(other)?.[1]) < number).length;
      return earlier === 0 ? tr("common.toolTerminal") : tr("terminal.numbered", { number: earlier + 1 });
    }
  }
};
