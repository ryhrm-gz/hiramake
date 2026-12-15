import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import {
  basenameOf,
  orderedProjects,
  projectDisambiguator,
  projectPendingApprovalCount,
  threadsForProject,
  threadsForWorktree,
  worktreeLabel,
  worktreesForProject,
} from "../../state/WorkspaceState";
import { type AppModel } from "./lib/AppModel";
import { isConnected, type WorkspaceResult } from "./lib/selection";
import {
  SidebarEvents,
  SidebarMessage,
  type SidebarProjectItem,
  SidebarProps,
} from "./lib/SidebarModel";
import { ProjectTree } from "./ProjectTree";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { sidebarIconClass, sidebarRowButtonClass, sidebarRowClass } from "./lib/styles";
import editPencilSvg from "iconoir/icons/regular/edit-pencil.svg" with { type: "text" };
import settingsSvg from "iconoir/icons/regular/settings.svg" with { type: "text" };

const NewThreadIcon = defineIcon(editPencilSvg);
const SettingsIcon = defineIcon(settingsSvg);

export { SidebarEvents, SidebarMessage, SidebarProps };

type H = HtmlNS.H<SidebarMessage>;

/** Derives compact summary props so text streaming or tab edits do not re-render Sidebar. */
export function buildSidebarProps(options: {
  readonly model: AppModel;
  readonly workspaceResult: WorkspaceResult;
  readonly activePath: string | null;
  readonly addingProject: boolean;
  readonly removingProject: boolean;
  readonly confirmingRemoval: boolean;
  readonly canStartThread: boolean;
}): SidebarProps {
  const { model, workspaceResult } = options;
  const connected = isConnected(workspaceResult);
  const workspace = AsyncResult.isSuccess(workspaceResult) ? workspaceResult.value : null;
  const ordered = workspace !== null ? orderedProjects(workspace) : [];
  const projects: Array<SidebarProjectItem> =
    workspace === null
      ? []
      : ordered.map((project) => ({
          cwd: project.cwd,
          name: basenameOf(project.cwd),
          disambiguator: projectDisambiguator(project, ordered),
          collapsed: model.collapsedProjects.includes(project.cwd),
          creating: model.creatingWorktrees.includes(project.cwd),
          approvalCount: projectPendingApprovalCount(threadsForProject(workspace, project.cwd)),
          worktrees: worktreesForProject(workspace, project.cwd).map((entry) => {
            const threads = threadsForWorktree(workspace, entry.path);
            return {
              path: entry.path,
              label: worktreeLabel(entry),
              isRoot: entry.isRoot,
              runningCount: threads.filter((thread) => thread.status === "running").length,
              approvalCount: projectPendingApprovalCount(threads),
              deleting: model.removingWorktrees.includes(entry.path),
            };
          }),
        }));

  return {
    connected,
    projects,
    activePath: options.activePath,
    showSettings: model.showSettings,
    error: model.error,
    addingProject: options.addingProject,
    removingProject: options.removingProject,
    confirmingRemoval: options.confirmingRemoval,
    canStartThread: options.canStartThread,
  };
}

/**
 * Isolated sidebar component so streaming deltas, tab switches, or terminal resizes do not re-render it.
 *
 * ```
 * aside sidebar
 * ├─ SidebarHeader
 * ├─ NewThreadRow
 * ├─ SidebarAlert (while there is an error)
 * ├─ ProjectTree
 * └─ SidebarFooter
 * ```
 */
export const SidebarNoDeps = Html.component({
  name: "Sidebar",
  props: SidebarProps,
  model: Schema.Null,
  message: SidebarMessage,
  events: SidebarEvents,
}).make({
  init: () => null,
  update: {
    ClickedNewThread: ($) => $.emit(SidebarEvents.ClickedNewThread()),
    ClickedAddProject: ($) => $.emit(SidebarEvents.ClickedAddProject()),
    DismissedError: ($) => $.emit(SidebarEvents.DismissedError()),
    ClickedSettings: ($) => $.emit(SidebarEvents.ClickedSettings()),
    ToggledProject: ($, { cwd, open }) => $.emit(SidebarEvents.ToggledProject({ cwd, open })),
    ClickedCreateWorktree: ($, { projectCwd }) =>
      $.emit(SidebarEvents.ClickedCreateWorktree({ projectCwd })),
    ClickedRemoveProject: ($, { cwd }) => $.emit(SidebarEvents.ClickedRemoveProject({ cwd })),
    SelectedWorktree: ($, { path }) => $.emit(SidebarEvents.SelectedWorktree({ path })),
    ClickedRemoveWorktree: ($, { path }) => $.emit(SidebarEvents.ClickedRemoveWorktree({ path })),
  },
  view: (h) => {
    const props = h.props;
    return h.aside.class("w-65 shrink-0 flex flex-col bg-side border-r border-ui overflow-hidden").children(
      SidebarHeader(h),
      NewThreadRow(h, props.connected && props.canStartThread),
      props.error !== null && SidebarAlert(h, props.error),
      ProjectTree(h, props),
      SidebarFooter(h, props.showSettings),
    );
  },
});

/** `header`: the sidebar's window-drag titlebar strip. */
const SidebarHeader = (h: H) => h.header.class("titlebar");

/** `div`: opens a new-thread composer in the selected worktree. */
const NewThreadRow = (h: H, enabled: boolean) =>
  h.div.class("shrink-0 px-2 pt-1 pb-2").children(
    h.div.class(sidebarRowClass(false)).children(
      Button(h, { props: { disabled: !enabled }, onPress: SidebarMessage.ClickedNewThread() })
        .class(sidebarRowButtonClass)
        .children(h.span.class(sidebarIconClass).children(NewThreadIcon(h)), "新しいスレッド"),
    ),
  );

/** `div`: the last sidebar action's error, dismissable. */
const SidebarAlert = (h: H, error: string) =>
  h.div
    .attr("role", "alert")
    .class("shrink-0 mb-2 mx-2 py-1.5 pl-2.5 pr-1.5 rounded-lg bg-re-bg border border-re-ui text-re-tx text-xs flex items-start justify-between gap-2")
    .children(
      h.span.class("min-w-0 wrap-anywhere").children(error),
      Button(h, { onPress: SidebarMessage.DismissedError() })
        .class("shrink-0 inline-flex p-0.5 cursor-pointer")
        .attr("aria-label", "サイドバーのエラーを閉じる")
        .children(CloseIcon(h)),
    );

/** `div`: the settings row. */
const SidebarFooter = (h: H, showSettings: boolean) =>
  h.div.class("shrink-0 p-2").children(
    h.div.class(sidebarRowClass(showSettings)).children(
      Button(h, { onPress: SidebarMessage.ClickedSettings() })
        .attr("aria-current", showSettings ? "page" : undefined)
        .class(sidebarRowButtonClass)
        .children(h.span.class(sidebarIconClass).children(SettingsIcon(h)), "設定"),
    ),
  );
