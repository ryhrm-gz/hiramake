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
import { Icon } from "../icon/Icon";
import folderPlusSvg from "iconoir/icons/regular/folder-plus.svg" with { type: "text" };
import { buttonClass } from "../kit/lib/styles";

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
  };
}

/**
 * Isolated sidebar component so streaming deltas, tab switches, or terminal resizes do not re-render it.
 *
 * ```
 * aside sidebar
 * ├─ SidebarHeader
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
    return h.aside.class("w-72.5 shrink-0 flex flex-col bg-bg border-r border-ui overflow-hidden").children(
      SidebarHeader(h),
      props.error !== null && SidebarAlert(h, props.error),
      ProjectTree(h, props),
      SidebarFooter(h, props.showSettings, {
        connected: props.connected,
        adding: props.addingProject,
      }),
    );
  },
});

/** `header`: the sidebar's window-drag titlebar strip. */
const SidebarHeader = (h: H) => {
  return h.header.class("titlebar flex items-center justify-between pl-[max(16px,var(--titlebar-inset-start))] pr-4");
};

/** `div`: the last sidebar action's error, dismissable. */
const SidebarAlert = (h: H, error: string) =>
  h.div
    .attr("role", "alert")
    .class("mt-2 mx-2 py-1.5 px-2.5 rounded-md bg-re-bg border border-re-ui text-re-tx text-xs flex items-center justify-between gap-2")
    .children(
      h.span(error),
      Button(h, { onPress: SidebarMessage.DismissedError() })
        .class("text-base leading-none cursor-pointer px-1")
        .attr("aria-label", "Dismiss sidebar error")
        .children("×"),
    );

/** `div`: the settings and add-project buttons. */
const SidebarFooter = (
  h: H,
  showSettings: boolean,
  options: { readonly connected: boolean; readonly adding: boolean },
) =>
  h.div.class("border-t border-ui p-2").children(
    Button(h, { onPress: SidebarMessage.ClickedSettings() })
      .attr("aria-current", showSettings ? "page" : undefined)
      .class("w-full text-left border rounded-md py-1.5 px-2 cursor-pointer text-sm hover:bg-bg-2", showSettings ? "bg-bg-2 border-bl text-tx" : "border-transparent text-tx-2")
      .children("⚙︎ Settings"),
    Button(h, {
      props: { disabled: !options.connected || options.adding },
      onPress: SidebarMessage.ClickedAddProject(),
    })
      .attr("aria-label", "Add project")
      .class(buttonClass("secondary"))
      .children(options.adding ? "Adding…" : Icon(h, folderPlusSvg)),
  );
