import { expect, test } from "bun:test";
import {
  addTab,
  autoTabId,
  closeEverywhere,
  closeTab,
  dropTab,
  effectivePanes,
  moveTab,
  openFirstTabs,
  openThread,
  openThreadIn,
  paneEdges,
  paneRects,
  panesOf,
  replaceTab,
  resizeAt,
  selectTab,
  showTool,
  threadTabOf,
  toolTitle,
  withoutLostThreads,
} from "../src/components/app/lib/panes";
import {
  makePane,
  makePanes,
  makeSplit,
  newThreadTab,
  threadBesideTools,
  threadTab,
  toolTab,
} from "../src/fixtures/panes";
import type { WorktreePanes } from "../src/state/OpenTabs";

/** Each pane's tabs, with the shown one in brackets. */
const tabsOf = (layout: WorktreePanes) =>
  Object.fromEntries(
    panesOf(layout.root).map((pane) => [
      pane.id,
      pane.tabs.map((tab) => {
        const key = tab._tag === "Thread" ? tab.threadId : tab._tag === "NewThread" ? tab.id : tab.tool;
        return key === pane.active ? `[${key}]` : key;
      }),
    ]),
  );

const rectsOf = (layout: WorktreePanes) =>
  Object.fromEntries(paneRects(layout).map(({ pane, rect }) => [pane.id, [rect.x, rect.y, rect.width, rect.height]]));

const one = makePanes(makePane("pane-0", [threadTab("t1"), threadTab("t2")]));

test("a worktree whose tabs were never touched has one pane with a composer", () => {
  const layout = effectivePanes({}, "/repo", null);
  expect(tabsOf(layout)).toEqual({ "pane-0": [`[${autoTabId("/repo")}]`] });
  expect(layout).toMatchObject({ focused: "pane-0", lastThread: autoTabId("/repo") });
});

test("tabs are added, shown, moved and closed in their pane, which goes with its last one", () => {
  const added = addTab(one, "pane-0", newThreadTab("new-1"));
  expect(tabsOf(added)).toEqual({ "pane-0": ["t1", "t2", "[new-1]"] });
  expect(added.lastThread).toBe("new-1");
  expect(tabsOf(moveTab(added, "new-1", 0))).toEqual({ "pane-0": ["[new-1]", "t1", "t2"] });
  expect(moveTab(added, "new-1", 5)).toEqual(added);

  // The neighbour of the one that was shown is shown, and another stays
  expect(tabsOf(closeTab(added, "new-1")!)).toEqual({ "pane-0": ["t1", "[t2]"] });
  expect(tabsOf(closeTab(selectTab(added, "t1"), "t1")!)).toEqual({ "pane-0": ["[t2]", "new-1"] });
  expect(tabsOf(closeTab(added, "t1")!)).toEqual({ "pane-0": ["t2", "[new-1]"] });

  const beside = threadBesideTools([threadTab("t1")], ["changes"]);
  const closed = closeTab(beside, "t1")!;
  expect(closed.root).toEqual(makePane("pane-1", [toolTab("changes")]));
  expect(closed).toMatchObject({ focused: "pane-1", lastThread: null });
  expect(closeTab(closed, "changes")).toBeNull();
});

test("a tab dropped on another pane joins its tabs, and at a side of one gets a pane of its own", () => {
  // A pane's only tab has nowhere to go in it
  expect(dropTab(one, "t1", "pane-0", null, "pane-1")).toBe(one);
  const alone = makePanes(makePane("pane-0", [threadTab("t1")]));
  expect(dropTab(alone, "t1", "pane-0", "right", "pane-1")).toBe(alone);

  const beside = dropTab(one, "t2", "pane-0", "right", "pane-1");
  expect(beside.root).toEqual(
    makeSplit("row", [makePane("pane-0", [threadTab("t1")]), makePane("pane-1", [threadTab("t2")])]),
  );
  expect(beside).toMatchObject({ focused: "pane-1", lastThread: "t2" });
  expect(rectsOf(beside)).toEqual({ "pane-0": [0, 0, 0.5, 1], "pane-1": [0.5, 0, 0.5, 1] });

  // Left and top put it before the pane
  expect(tabsOf(dropTab(one, "t2", "pane-0", "left", "pane-1"))).toEqual({ "pane-1": ["[t2]"], "pane-0": ["[t1]"] });

  // Below one of two that are side by side, it shares only that one's room
  const three = dropTab(addTab(beside, "pane-0", toolTab("files")), "files", "pane-1", "bottom", "pane-2");
  expect(rectsOf(three)).toEqual({
    "pane-0": [0, 0, 0.5, 1],
    "pane-1": [0.5, 0, 0.5, 0.5],
    "pane-2": [0.5, 0.5, 0.5, 0.5],
  });

  // Beside one of them it takes half of that one's, as another of the row
  const row = dropTab(addTab(beside, "pane-0", toolTab("files")), "files", "pane-1", "right", "pane-2");
  expect(rectsOf(row)).toEqual({ "pane-0": [0, 0, 0.5, 1], "pane-1": [0.5, 0, 0.25, 1], "pane-2": [0.75, 0, 0.25, 1] });

  // The pane it leaves empty is gone, and what was split for it is one again
  const stacked = dropTab(beside, "t1", "pane-1", "top", "pane-2");
  expect(stacked.root).toEqual(
    makeSplit("column", [makePane("pane-2", [threadTab("t1")]), makePane("pane-1", [threadTab("t2")])]),
  );
  const joined = dropTab(stacked, "t1", "pane-1", null, "pane-3");
  expect(joined.root).toEqual(makePane("pane-1", [threadTab("t2"), threadTab("t1")], "t1"));
  expect(joined.focused).toBe("pane-1");
});

test("the edge between two panes gives room of the one to the other", () => {
  const layout = makePanes(
    makeSplit("row", [
      makePane("pane-0", [threadTab("t1")]),
      makeSplit("column", [makePane("pane-1", [toolTab("changes")]), makePane("pane-2", [toolTab("terminal-1")])]),
    ]),
  );
  expect(paneEdges(layout)).toEqual([
    { path: [], index: 0, direction: "row", from: 0, at: 0.5, to: 1, start: 0, length: 1 },
    { path: [1], index: 0, direction: "column", from: 0, at: 0.5, to: 1, start: 0.5, length: 0.5 },
  ]);
  const wider = resizeAt(layout, { path: [], index: 0 }, 0.75);
  const lower = resizeAt(wider, { path: [1], index: 0 }, 0.2);
  expect(rectsOf(lower)).toEqual({
    "pane-0": [0, 0, 0.75, 1],
    "pane-1": [0.75, 0, 0.25, 0.2],
    "pane-2": [0.75, 0.2, 0.25, 0.8],
  });
  expect(paneEdges(one)).toEqual([]);
});

test("a tool that is shown from elsewhere goes to a pane of tools, or to a new one beside the user's", () => {
  const thread = makePanes(makePane("pane-0", [threadTab("t1")]));
  const beside = showTool(thread, "changes", "pane-1", { focus: true });
  expect(beside).toEqual(threadBesideTools([threadTab("t1")], ["changes"], { focused: "pane-1" }));
  expect(beside.lastThread).toBe("t1");

  const two = showTool(beside, "files", "pane-2", { focus: true });
  expect(tabsOf(two)).toEqual({ "pane-0": ["[t1]"], "pane-1": ["changes", "[files]"] });
  expect(tabsOf(showTool(two, "changes", "pane-2", { focus: true }))).toEqual({
    "pane-0": ["[t1]"],
    "pane-1": ["[changes]", "files"],
  });

  // Without the focus the user stays where they are
  const back = selectTab(two, "t1");
  expect(showTool(back, "run", "pane-2", { focus: false })).toMatchObject({ focused: "pane-0" });

  // One pane with a tool in front takes the others
  const mixed = makePanes(makePane("pane-0", [threadTab("t1"), toolTab("changes")], "changes"));
  expect(tabsOf(showTool(mixed, "files", "pane-1", { focus: true }))).toEqual({
    "pane-0": ["t1", "changes", "[files]"],
  });
});

test("a file is shown beside the list it was picked in, where another file is already", () => {
  const files = makePanes(
    makeSplit("row", [makePane("pane-0", [toolTab("files")]), makePane("pane-1", [toolTab("changes")])]),
    { focused: "pane-0" },
  );
  const inFront = showTool(files, "file:a.ts", "pane-2", { focus: true });
  expect(tabsOf(inFront)).toEqual({ "pane-0": ["files", "[file:a.ts]"], "pane-1": ["[changes]"] });

  const beside = makePanes(
    makeSplit("row", [makePane("pane-0", [toolTab("files")]), makePane("pane-1", [toolTab("file:a.ts")])]),
    { focused: "pane-0" },
  );
  expect(tabsOf(showTool(beside, "file:b.ts", "pane-2", { focus: true }))).toEqual({
    "pane-0": ["[files]"],
    "pane-1": ["file:a.ts", "[file:b.ts]"],
  });
});

test("the tab of a file goes by its name, with as many folders as tell it from another", () => {
  const tabs = ["file:a/src/x.ts", "file:b/src/x.ts", "file:y.ts"] as const;
  const layout = makePanes(makePane("pane-0", tabs.map(toolTab)));
  expect(tabs.map((tool) => toolTitle(layout, tool, "en"))).toEqual(["x.ts – a/src", "x.ts – b/src", "y.ts"]);
});

test("what comes from elsewhere is written in the thread the user was last in", () => {
  const beside = threadBesideTools([threadTab("t1"), newThreadTab("new-1")], ["changes"], { focused: "pane-1" });
  expect(threadTabOf(beside)).toEqual(threadTab("t1"));
  expect(threadTabOf(selectTab(selectTab(beside, "new-1"), "changes"))).toEqual(newThreadTab("new-1"));
  // The one that takes its place is the last one then
  expect(threadTabOf(replaceTab(beside, "t1", [newThreadTab("new-2")], "new-2"))).toEqual(newThreadTab("new-2"));
  expect(threadTabOf(makePanes(makePane("pane-0", [toolTab("files")])))).toBeNull();

  // A thread opens where the user was last in one
  expect(tabsOf(openThread(beside, "t2"))).toEqual({ "pane-0": ["t1", "new-1", "[t2]"], "pane-1": ["[changes]"] });
  expect(openThread(beside, "t2").focused).toBe("pane-0");
  expect(tabsOf(openThread(beside, "new-1"))).toEqual({ "pane-0": ["t1", "[new-1]"], "pane-1": ["[changes]"] });
});

test("the threads to see take a worktree's first tabs only while it has none but its composer", () => {
  const auto = autoTabId("/repo");
  const opened = openFirstTabs({}, "/repo", ["t1", "t2"]);
  expect(tabsOf(opened["/repo"]!)).toEqual({ "pane-0": [auto, "[t1]", "t2"] });
  expect(opened["/repo"]!.lastThread).toBe("t1");
  expect(openFirstTabs(opened, "/repo", ["t3"])).toBe(opened);
  expect(openFirstTabs({}, "/repo", [])).toEqual({});

  // A thread opened in a worktree that was never touched takes its composer's place
  expect(tabsOf(openThreadIn({}, "/repo", null, "t1")["/repo"]!)).toEqual({ "pane-0": ["[t1]"] });
});

test("a thread that is gone is closed in whatever worktree it is", () => {
  const panes = {
    "/a": threadBesideTools([threadTab("t1"), threadTab("lost")], ["changes"]),
    "/b": makePanes(makePane("pane-0", [threadTab("lost-2")])),
  };
  const kept = withoutLostThreads(panes, (threadId) => threadId === "t1");
  expect(Object.keys(kept)).toEqual(["/a"]);
  expect(tabsOf(kept["/a"]!)).toEqual({ "pane-0": ["[t1]"], "pane-1": ["[changes]"] });
  expect(withoutLostThreads(kept, () => true)).toBe(kept);
  expect(closeEverywhere(kept, "t9")).toBe(kept);
});

test("terminals are told apart by the order they were opened in", () => {
  const layout = threadBesideTools([threadTab("t1"), toolTab("terminal-7")], ["terminal-3", "files", "terminal-12"]);
  expect(
    (["terminal-3", "terminal-7", "terminal-12", "files"] as const).map((tool) => toolTitle(layout, tool)),
  ).toEqual(["Terminal", "Terminal 2", "Terminal 3", "Files"]);
});

test("a phone has all of a project's and a worktree's tabs in one pane", () => {
  expect(tabsOf(effectivePanes({}, "/lead", "lead", true))).toEqual({
    "pane-0": ["[lead]", "projectThreads", "projectMemos", "projectSettings"],
  });
  const thread = makePanes(makePane("pane-0", [threadTab("t1")], "t1"));
  const changes = showTool(thread, "changes", "pane-1", { focus: true, phone: true });
  expect(tabsOf(changes)).toEqual({ "pane-0": ["t1", "[changes]"] });
  expect(tabsOf(showTool(selectTab(changes, "t1"), "file:a.ts", "pane-2", { focus: true, phone: true }))).toEqual({
    "pane-0": ["t1", "changes", "[file:a.ts]"],
  });
});
