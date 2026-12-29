import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { isAtWork, projectAt, type WorkspaceState } from "@hiramake/protocol";
import { PaneAction, type PaneTabItem, PaneState } from "@hiramake/protocol/window";
import { currentLanguage, t } from "../../services/AppLanguage";
import type { Pane, Tab, WorktreePanes } from "../../state/OpenTabs";
import {
  isThreadBeingNamed,
  isThreadUnread,
  pendingApprovalCount,
  threadTitle,
} from "../../state/WorkspaceState";
import { splitPath } from "../files/lib/fileTree";
import { fileKind } from "../icon/FileIcon";
import { activeTabOf, filePathOf, panesOf, tabKey, toolTitle } from "./lib/panes";
import { FollowFocus, HoldPane, ShowPane } from "./lib/windowParts";

const summarizeTab = (
  workspace: WorkspaceState,
  layout: WorktreePanes,
  tab: Tab,
  watchedThreads: ReadonlyArray<string>,
  language: Language,
): PaneTabItem => {
  const tr = t(language);
  const key = tabKey(tab);
  const quiet = {
    naming: false,
    tool: null,
    file: null,
    provider: null,
    running: false,
    approvals: 0,
    unread: false,
    failed: false,
  };
  if (tab._tag === "Tool") {
    const file = filePathOf(tab.tool);
    return {
      ...quiet,
      key,
      title: toolTitle(layout, tab.tool, language),
      tool: tab.tool,
      file: file === null ? null : fileKind(splitPath(file).name),
    };
  }
  if (tab._tag === "NewThread") return { ...quiet, key, title: tr("common.newThread") };
  const thread = workspace.threads.get(tab.threadId);
  if (thread === undefined) return { ...quiet, key, title: tr("app.starting"), running: true };
  return {
    key,
    // Its title is the project's name, which the sidebar has.
    title: thread.project?.role === "lead" ? tr("common.projectLead") : threadTitle(thread, language),
    naming: isThreadBeingNamed(workspace, thread),
    tool: null,
    file: null,
    provider: thread.provider,
    running: isAtWork(thread),
    approvals: pendingApprovalCount(workspace, thread),
    unread: isThreadUnread(thread, watchedThreads),
    failed: thread.failed,
  };
};

/** Derives compact summary props so text streaming does not send the tabs again. */
export const buildPaneState = (options: {
  readonly path: string;
  readonly workspace: WorkspaceState;
  readonly layout: WorktreePanes;
  readonly pane: Pane;
  /** It begins at the page's top. */
  readonly top: boolean;
  /** The threads the user has before them. */
  readonly watchedThreads: ReadonlyArray<string>;
  readonly language?: Language | undefined;
}): PaneState => {
  const { layout, pane } = options;
  const language = options.language ?? currentLanguage();
  const active = activeTabOf(pane);
  return {
    path: options.path,
    project: projectAt(options.workspace, options.path) !== undefined,
    activeKey: active === undefined ? null : tabKey(active),
    tabs: pane.tabs.map((tab) => summarizeTab(options.workspace, layout, tab, options.watchedThreads, language)),
    focused: layout.focused === pane.id,
    top: options.top,
    alone: panesOf(layout.root).length === 1,
  };
};

const PaneViewMessage = UiSchema.TaggedEnum({ Acted: { action: PaneAction } });

/** The room at a pane's top for its tabs, where that is not the toolbar's. */
const headClass = "pt-11 [--pane-head:--spacing(11)]";

/**
 * One of the shown worktree's panes. Its tabs are the app's to draw (`PaneBars.swift`), in the window's toolbar while
 * the pane begins at the page's top, and else at the pane's own top; the page has only the active one's panel, below
 * the room for them (`--pane-head`). It is a component of its own so that a change in there does not go over the tabs.
 *
 * ```
 * div pane  HoldPane
 * ├─ div (shows nothing)  ShowPane
 * └─ div pane-body  FollowFocus
 *    └─ h.slots.content
 * ```
 */
export const PaneViewNoDeps = Html.component({
  name: "PaneView",
  props: Schema.Struct({ id: Schema.String, state: PaneState }),
  model: Schema.Null,
  message: PaneViewMessage,
  events: PaneAction,
  slots: ["content"],
}).make({
  init: () => null,
  update: { Acted: ($, { action }) => $.emit(action) },
  view: (h) => {
    const { id, state } = h.props;
    return h.div
      .class(
        "size-full min-h-0 min-w-0 flex flex-col overflow-hidden bg-bg",
        state.top ? "pt-(--toolbar-height) [--pane-head:var(--toolbar-height)]" : headClass,
      )
      .onMount(HoldPane({ id }))
      .children(
        h.div
          .key("window-part")
          .class("hidden")
          .onMount(ShowPane({ id, state }).pipe(Mount.map((action) => PaneViewMessage.Acted({ action })))),
        h.div
          .key("body")
          .class("flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden")
          .onMount(
            FollowFocus().pipe(Mount.map(() => PaneViewMessage.Acted({ action: PaneAction.Focused() }))),
          )
          .children(h.slots.content),
      );
  },
});
