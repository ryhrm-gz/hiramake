import type { Html } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { PrimaryBranchMarkNoDeps } from "../git/PrimaryBranchMark";
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge";
import { PlusIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { badgeClass, collapsePanelClass, iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { approvalsLabel } from "./lib/labels";
import {
  SidebarMessage,
  type SidebarProjectItem,
  type SidebarProps,
  type SidebarWorktreeItem,
} from "./lib/SidebarModel";
import { sidebarIconClass, sidebarRowButtonClass, sidebarRowClass } from "./lib/styles";
import folderPlusSvg from "@tabler/icons/outline/folder-plus.svg" with { type: "text" };
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };
import chevronRightSvg from "@tabler/icons/outline/chevron-right.svg" with { type: "text" };
import trashSvg from "@tabler/icons/outline/trash.svg" with { type: "text" };

const FolderIcon = defineIcon(folderSvg);
const FolderPlusIcon = defineIcon(folderPlusSvg);
const ChevronIcon = defineIcon(chevronRightSvg);
const TrashIcon = defineIcon(trashSvg, { size: 14 });

type H = Html.H<SidebarMessage>;

/**
 * ```
 * nav project-tree
 * ├─ ProjectsHeading
 * └─ ProjectGroup (one per project) | p tree-empty (no projects)
 * ```
 */
export const ProjectTree = (h: H, state: SidebarProps) =>
  h.nav
    .attr("aria-label", "プロジェクト")
    .class("flex-1 min-h-0 overflow-y-auto px-2 pb-2 flex flex-col")
    .children(
      ProjectsHeading(h, state),
      state.projects.length === 0
        ? h.p
            .class("my-1 mx-2.5 text-xs text-tx-2")
            .children(
              state.connected
                ? "プロジェクトがまだありません。Git リポジトリのフォルダを選択して追加してください。"
                : "サーバー接続を待機中…",
            )
        : h.div.class("flex flex-col gap-3").children(state.projects.map((project) => ProjectGroup(h, state, project))),
    );

/** `div`: the list's heading and the add-project button. */
const ProjectsHeading = (h: H, state: SidebarProps) =>
  h.div.class("shrink-0 flex items-center justify-between h-8 pl-2.5 pr-1 text-xs text-tx-2").children(
    h.h2("プロジェクト"),
    withTip(h, {
      key: "add-project",
      label: state.addingProject ? "プロジェクトを追加中…" : "プロジェクトを追加",
      trigger: Button(h, {
        props: { disabled: !state.connected || state.addingProject },
        onPress: SidebarMessage.ClickedAddProject(),
      })
        .attr("aria-label", "プロジェクトを追加")
        .attr("aria-busy", state.addingProject ? "true" : undefined)
        .class(iconButtonClass())
        .children(FolderPlusIcon(h)),
    }),
  );

/**
 * ```
 * section project-group (Collapsible)
 * ├─ div project-row
 * │  ├─ button project-toggle  ProjectToggleLabel
 * │  └─ ProjectActions
 * └─ div panel (Collapsible panel: the animated height)
 *    └─ div worktree-list
 *       └─ WorktreeRow (one per worktree)
 * ```
 */
const ProjectGroup = (h: H, state: SidebarProps, project: SidebarProjectItem) =>
  Collapsible(h, {
    key: project.cwd,
    props: { open: !project.collapsed },
    onEmit: {
      Toggled: ({ open }) => SidebarMessage.ToggledProject({ cwd: project.cwd, open }),
      Settled: () => undefined,
    },
    view: (collapsible) =>
      collapsible
        .root(h.section.class("flex flex-col gap-px"))
        .children(
          h.div
            .class("group/project", sidebarRowClass(false))
            .children(
              collapsible
                .trigger(h.button.class("group/toggle", sidebarRowButtonClass))
                .children(ProjectToggleLabel(h, project)),
              ProjectActions(h, state, project),
            ),
          collapsible
            .panel(h.div.class(collapsePanelClass))
            ?.children(
              h.div
                .class("flex flex-col gap-px")
                .children(project.worktrees.map((entry) => WorktreeRow(h, state, entry))),
            ),
        ),
  });

/** A folder that turns into a chevron on hover, the project's name, and its approvals while it is collapsed. */
const ProjectToggleLabel = (h: H, project: SidebarProjectItem) => [
  h.span
    .attr("aria-hidden", "true")
    .class(sidebarIconClass)
    .children(
      h.span.class("inline-flex group-hover/project:hidden").children(FolderIcon(h)),
      h.span
        .class(
          "hidden group-hover/project:inline-flex transition-[rotate] duration-250 ease-smooth-out motion-reduce:transition-none group-data-panel-open/toggle:rotate-90",
        )
        .children(ChevronIcon(h)),
    ),
  h.span.class("min-w-0 truncate").children(project.name),
  project.disambiguator !== null &&
    h.span.class("min-w-0 shrink-2 text-2xs text-tx-2 truncate").children(project.disambiguator),
  project.collapsed &&
    project.approvalCount > 0 &&
    h.span.class("ml-auto", badgeClass("approval")).children(approvalsLabel(project.approvalCount)),
];

/** `div`: remove project and new worktree, shown while the row is hovered or focused. */
const ProjectActions = (h: H, state: SidebarProps, project: SidebarProjectItem) =>
  h.div
    .class(
      "shrink-0 flex items-center pr-1",
      !project.creating && "opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100",
    )
    .children(
      withTip(h, {
        key: "remove-project",
        label: "プロジェクトを削除",
        trigger: Button(h, {
          props: { disabled: !state.connected || state.removingProject || state.confirmingRemoval },
          onPress: SidebarMessage.ClickedRemoveProject({ cwd: project.cwd }),
        })
          .attr("aria-label", `プロジェクト ${project.name} を削除`)
          .class(iconButtonClass())
          .children(TrashIcon(h)),
      }),
      withTip(h, {
        key: "new-worktree",
        label: project.creating ? "Worktree を作成中…" : "新しい Worktree",
        trigger: Button(h, {
          props: { disabled: !state.connected || project.creating },
          onPress: SidebarMessage.ClickedCreateWorktree({ projectCwd: project.cwd }),
        })
          .attr("aria-label", `${project.name} に新しい Worktree を作成`)
          .attr("aria-busy", project.creating ? "true" : undefined)
          .class(iconButtonClass(), project.creating && "motion-safe:animate-pulse")
          .children(PlusIcon(h)),
      }),
    );

/**
 * ```
 * div worktree-row
 * ├─ button worktree-item  WorktreeMark, WorktreeName, WorktreeRowMeta
 * └─ button worktree-delete (not on the project folder), over the meta on hover
 * ```
 */
const WorktreeRow = (h: H, state: SidebarProps, entry: SidebarWorktreeItem) => {
  const isActive = state.activePath === entry.path;
  return h.div
    .key(entry.path)
    .class("group/worktree", sidebarRowClass(isActive))
    .children(
      withTip(h, {
        key: `select:${entry.path}`,
        label: entry.path,
        side: "right",
        trigger: Button(h, { onPress: SidebarMessage.SelectedWorktree({ path: entry.path }) })
          .attr("aria-current", isActive ? "true" : undefined)
          .attr("aria-busy", entry.deleting ? "true" : undefined)
          .class(sidebarRowButtonClass)
          .children(
            WorktreeMark(h, entry),
            WorktreeName(h, state.connected, entry),
            WorktreeRowMeta(h, state.connected, entry),
          ),
      }),
      !entry.isRoot &&
        withTip(h, {
          key: `delete:${entry.path}`,
          label: "Worktree を削除",
          trigger: Button(h, {
            props: { disabled: !state.connected || entry.deleting || state.confirmingRemoval },
            onPress: SidebarMessage.ClickedRemoveWorktree({ path: entry.path }),
          })
            .attr("aria-label", `Worktree ${entry.label} を削除`)
            .class(
              iconButtonClass(),
              "absolute right-1 opacity-0 focus-visible:opacity-100 focus-visible:bg-side-3 group-hover/worktree:enabled:opacity-100",
            )
            .children(TrashIcon(h)),
        }),
    );
};

/** The row's icon column, which lines the label up with the project's name: a dot while the worktree waits for an approval, runs or failed setup, else empty. */
const WorktreeMark = (h: H, entry: SidebarWorktreeItem) =>
  h.span
    .attr("aria-hidden", "true")
    .class(sidebarIconClass)
    .children(
      entry.approvalCount > 0
        ? h.span.class("size-1.75 rounded-full bg-ye")
        : entry.runningCount > 0 || entry.setupStatus === "running"
          ? h.span.class("size-1.75 rounded-full bg-bl motion-safe:animate-pulse")
          : entry.setupStatus === "failed" && h.span.class("size-1.75 rounded-full bg-re"),
    );

/** `span`: the row's label, marked when it names the primary branch. */
const WorktreeName = (h: H, connected: boolean, entry: SidebarWorktreeItem) =>
  h.span.class("min-w-0 flex items-center gap-1.5").children(
    h.span.class("min-w-0 truncate", entry.unnamed && "text-tx-2").children(entry.label),
    PrimaryBranchMarkNoDeps(h, {
      key: `sidebar-primary:${entry.path}`,
      props: { path: entry.path, branch: entry.branch, connected },
    }),
  );

/** `span`: the git state and what the worktree is doing, making way for the delete button on hover. */
const WorktreeRowMeta = (h: H, connected: boolean, entry: SidebarWorktreeItem) =>
  h.span
    .class(
      "ml-auto shrink-0 flex items-center gap-1.5 text-2xs text-tx-2",
      !entry.isRoot && !entry.deleting && "group-hover/worktree:opacity-0",
    )
    .children(
      entry.isRoot && h.span.class("sr-only").children("プロジェクトフォルダ"),
      entry.runningCount > 0 && h.span.class("sr-only").children("実行中"),
      entry.approvalCount > 0 && h.span.class("text-ye-tx").children(approvalsLabel(entry.approvalCount)),
      entry.deleting
        ? h.span("削除中…")
        : entry.setupStatus === "running"
          ? h.span("セットアップ中…")
          : entry.setupStatus === "failed" && h.span.class("text-re-tx").children("セットアップ失敗"),
      WorktreeGitBadgeNoDeps(h, {
        key: `sidebar-git:${entry.path}`,
        props: { path: entry.path, connected },
      }),
    );
