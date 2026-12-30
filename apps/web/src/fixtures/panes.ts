import type { ToolTab } from "@hiramake/protocol/window";
import { panesOf, tabKey } from "../components/app/lib/panes";
import type { Pane, PaneNode, Tab, WorktreePanes } from "../state/OpenTabs";

export const threadTab = (threadId: string) => ({ _tag: "Thread", threadId }) as const;

export const newThreadTab = (id: string) => ({ _tag: "NewThread", id }) as const;

export const toolTab = (tool: ToolTab) => ({ _tag: "Tool", tool }) as const;

/** A pane with `tabs`, of which the first is shown unless `active` is another. */
export const makePane = (id: string, tabs: ReadonlyArray<Tab>, active?: string): Pane => ({
  _tag: "Pane",
  id,
  tabs,
  active: active ?? (tabs[0] === undefined ? null : tabKey(tabs[0])),
});

/** `nodes` beside each other, or below each other with `column`, each with the same room. */
export const makeSplit = (direction: "row" | "column", nodes: ReadonlyArray<PaneNode>): PaneNode => ({
  _tag: "Split",
  direction,
  parts: nodes.map((node) => ({ size: 1, node })),
});

/**
 * A worktree's panes. The user is in the first one unless `focused` is another, and was last in the thread or composer
 * that the first pane with one shows.
 */
export const makePanes = (
  root: PaneNode,
  options: { readonly focused?: string; readonly lastThread?: string | null } = {},
): WorktreePanes => {
  const panes = panesOf(root);
  const shown = panes.flatMap((pane) => pane.tabs.filter((tab) => tabKey(tab) === pane.active));
  const thread = shown.find((tab) => tab._tag !== "Tool");
  return {
    root,
    focused: options.focused ?? panes[0]!.id,
    lastThread: options.lastThread === undefined ? (thread === undefined ? null : tabKey(thread)) : options.lastThread,
  };
};

/** A thread's pane with a pane of tools right of it, as a worktree has once a tool is opened from a thread. */
export const threadBesideTools = (
  thread: ReadonlyArray<Tab>,
  tools: ReadonlyArray<ToolTab>,
  options: { readonly active?: ToolTab; readonly focused?: string } = {},
): WorktreePanes =>
  makePanes(
    makeSplit("row", [makePane("pane-0", thread), makePane("pane-1", tools.map(toolTab), options.active)]),
    options,
  );
