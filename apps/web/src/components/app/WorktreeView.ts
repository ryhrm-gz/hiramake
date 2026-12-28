import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { WorkspaceState } from "@hiramake/protocol";
import { TabBarAction, TabBarState, type WorktreeTabItem } from "@hiramake/protocol/window";
import type { Tab, WorktreeTabs } from "../../state/OpenTabs";
import {
  isAtWork,
  isThreadBeingNamed,
  isThreadUnread,
  pendingApprovalCount,
  threadTitle,
  type WorktreeEntry,
} from "../../state/WorkspaceState";
import { tabKey } from "./lib/tabs";
import { ShowTabBar } from "./lib/windowParts";

const summarizeTab = (workspace: WorkspaceState, tab: Tab, watchedThread: string | null): WorktreeTabItem => {
  const key = tabKey(tab);
  const quiet = { naming: false, provider: null, running: false, approvals: 0, unread: false };
  if (tab._tag === "NewThread") return { ...quiet, key, title: "新しいスレッド" };
  const thread = workspace.threads.get(tab.threadId);
  if (thread === undefined) return { ...quiet, key, title: "開始中…", running: true };
  return {
    key,
    title: threadTitle(thread),
    naming: isThreadBeingNamed(workspace, thread),
    provider: thread.provider,
    running: isAtWork(thread),
    approvals: pendingApprovalCount(workspace, thread),
    unread: isThreadUnread(thread, watchedThread),
  };
};

/** Derives compact summary props so text streaming does not send the tabs again. */
export const buildTabBarState = (options: {
  readonly entry: WorktreeEntry;
  readonly workspace: WorkspaceState;
  readonly tabs: WorktreeTabs;
  readonly active: Tab | undefined;
  readonly panel: TabBarState["panel"];
  /** The thread the user has before them. */
  readonly watchedThread: string | null;
}): TabBarState => ({
  path: options.entry.path,
  activeKey: options.active === undefined ? null : tabKey(options.active),
  tabs: options.tabs.items.map((tab) => summarizeTab(options.workspace, tab, options.watchedThread)),
  panel: options.panel,
});

const WorktreeViewMessage = UiSchema.TaggedEnum({ Acted: { action: TabBarAction } });

/**
 * The shown worktree. Its tabs are in the window's toolbar, where the app draws them (`ToolbarView.swift`); the page
 * has only the active one's panel. It is a component of its own so that a change in there does not go over the tabs.
 *
 * ```
 * div worktree-view
 * ├─ div (shows nothing)  ShowTabBar
 * └─ h.slots.content
 * ```
 */
export const WorktreeViewNoDeps = Html.component({
  name: "WorktreeView",
  props: TabBarState,
  model: Schema.Null,
  message: WorktreeViewMessage,
  events: TabBarAction,
  slots: ["content"],
}).make({
  init: () => null,
  update: { Acted: ($, { action }) => $.emit(action) },
  view: (h) =>
    h.div
      .class("flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden")
      .children(
        h.div
          .class("hidden")
          .onMount(ShowTabBar({ state: h.props }).pipe(Mount.map((action) => WorktreeViewMessage.Acted({ action })))),
        h.slots.content,
      ),
});
