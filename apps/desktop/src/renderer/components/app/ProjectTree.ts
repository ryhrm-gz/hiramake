import type { Html } from "effect/ui/html"
import { Button, Collapsible } from "effect/ui/kit"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { withTip } from "../kit/Tip"
import { approvalsLabel } from "./lib/labels"
import {
  SidebarMessage,
  type SidebarProjectItem,
  type SidebarProps,
  type SidebarWorktreeItem,
} from "./lib/SidebarModel"
import { badgeClass, iconButtonClass } from "../kit/lib/styles"
import { Icon } from "../icon/Icon";

import navArrowRightSvg from 'iconoir/icons/regular/nav-arrow-right.svg' with { type: 'text' }
import plusSvg from 'iconoir/icons/regular/plus.svg' with { type: 'text' }

type H = Html.H<SidebarMessage>

/**
 * ```
 * nav project-tree
 * ├─ ProjectGroup (one per project)
 * └─ p tree-empty (no projects)
 * ```
 */
export const ProjectTree = (h: H, state: SidebarProps) =>
  h.nav.attr("aria-label", "プロジェクト").class("flex-1 overflow-y-auto p-2 flex flex-col gap-2").children(
    state.projects.length === 0
      ? h.p.class("my-3 mx-2 text-xs text-tx-2").children(
        state.connected ? "プロジェクトがまだありません。Git リポジトリのフォルダを選択して追加してください。" : "サーバー接続を待機中…",
      )
      : state.projects.map((project) => ProjectGroup(h, state, project)),
  )

/**
 * ```
 * section project-group (Collapsible)
 * ├─ div project-row
 * │  ├─ button project-toggle-btn  ProjectToggleLabel
 * │  └─ ProjectActions
 * └─ div worktree-list
 *    └─ WorktreeRow (one per worktree)
 * ```
 */
const ProjectGroup = (
  h: H,
  state: SidebarProps,
  project: SidebarProjectItem,
) =>
  Collapsible(h, {
    key: project.cwd,
    props: { open: !project.collapsed },
    onEmit: {
      Toggled: ({ open }) => SidebarMessage.ToggledProject({ cwd: project.cwd, open }),
      Settled: () => undefined,
    },
    view: (collapsible) =>
      collapsible.root(h.section.class("flex flex-col")).children(
        h.div.class("flex items-center gap-1 h-10").children(
          collapsible.trigger(h.button.class("flex-1 group justify-between min-w-0 text-left text-tx border border-transparent rounded-md py-1.5 px-2 cursor-pointer flex items-center gap-1.5 hover:bg-bg-2 focus-visible:outline-2 focus-visible:outline-bl focus-visible:outline-offset-1")).children(
            h.div(
              h.span.class("flex-1 min-w-0 flex flex-col").children(
              h.span.class("font-semibold text-sm truncate").children(project.name),
              project.disambiguator !== null &&
                h.span.class("text-3xs text-tx-2 truncate").children(project.disambiguator),
            ),
            h.span
              .attr("aria-hidden", "true")
              .class("shrink-0 w-3 text-tx-2 hidden group-hover:block ml-2 rotate-0 group-data-panel-open:rotate-90 transition-transform")
              .children(Icon(h, navArrowRightSvg)),).class('grid grid-cols-[1fr_auto] items-center'),
            project.collapsed &&
            project.approvalCount > 0 &&
            h.span
              .class(badgeClass("approval"))
              .children(approvalsLabel(project.approvalCount)),
            // h.div(ProjectActions(h, state, project)),
            withTip(h, {
              key: "new-worktree",
              side: 'top',
              label: project.creating ? "Worktree を作成中…" : "新しい Worktree",
              trigger: Button(h, {
                props: { disabled: !state.connected || project.creating },
                onPress: SidebarMessage.ClickedCreateWorktree({ projectCwd: project.cwd }),
              })
                .attr("aria-label", `${project.name} に新しい Worktree を作成`)
                .attr("aria-busy", project.creating ? "true" : undefined)
                .class(iconButtonClass())
                .children(Icon(h, plusSvg)),
            }),
          ),
        ),
        collapsible.panel(h.div.class("flex flex-col gap-0.5 pl-4.5"))?.children(
          project.worktrees.map((entry) => WorktreeRow(h, state, entry)),
        ),
      ),
  })

  



/** `div`: new worktree, remove project. */
const ProjectActions = (h: H, state: SidebarProps, project: SidebarProjectItem) =>
  h.div.class("flex items-center gap-0.5 shrink-0").children(
    withTip(h, {
      key: "new-worktree",
      label: project.creating ? "Worktree を作成中…" : "新しい Worktree",
      trigger: Button(h, {
        props: { disabled: !state.connected || project.creating },
        onPress: SidebarMessage.ClickedCreateWorktree({ projectCwd: project.cwd }),
      })
        .attr("aria-label", `${project.name} に新しい Worktree を作成`)
        .attr("aria-busy", project.creating ? "true" : undefined)
        .class(iconButtonClass())
        .children(project.creating ? "…" : "+"),
    }),
    withTip(h, {
      key: "remove-project",
      label: "プロジェクトを削除",
      trigger: Button(h, {
        props: { disabled: !state.connected || state.removingProject },
        onPress: SidebarMessage.ClickedRemoveProject({ cwd: project.cwd }),
      })
        .attr("aria-label", `プロジェクト ${project.name} を削除`)
        .class(iconButtonClass())
        .children("×"),
    }),
  )

/**
 * ```
 * div worktree-row
 * ├─ button worktree-item  WorktreeRowLabel
 * └─ button worktree-delete-btn (not on the project folder)
 * ```
 */
const WorktreeRow = (h: H, state: SidebarProps, entry: SidebarWorktreeItem) => {
  const isActive = state.activePath === entry.path
  return h.div
    .key(entry.path)
    .class("group flex items-center gap-0.5")
    .children(
      withTip(h, {
        key: `select:${entry.path}`,
        label: entry.path,
        side: "right",
        trigger: Button(h, { onPress: SidebarMessage.SelectedWorktree({ path: entry.path }) })
          .attr("aria-current", isActive ? "true" : undefined)
          .attr("aria-busy", entry.deleting ? "true" : undefined)
          .class("flex-1 min-w-0 text-left text-tx border rounded-lg py-1.5 px-2.25 cursor-pointer flex items-center gap-1.5 text-sm hover:bg-bg-2 focus-visible:outline-2 focus-visible:outline-bl focus-visible:outline-offset-1", isActive ? "bg-bg-2 border-bl" : "border-transparent")
          .children(WorktreeRowLabel(h, state.connected, entry)),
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
            .class(iconButtonClass(), "shrink-0 opacity-0 focus-visible:opacity-100 group-hover:enabled:opacity-100")
            .children("×"),
        }),
    )
}

/** Branch name, project-folder star, and the git / approval / running / deleting badges. */
const WorktreeRowLabel = (h: H, connected: boolean, entry: SidebarWorktreeItem) => [
  h.span.class("min-w-0 truncate").children(entry.label),
  entry.isRoot &&
    h.span
      .attr("aria-label", "プロジェクトフォルダ")
      .class("shrink-0 text-2xs text-tx-3")
      .children("★"),
  h.span.class("ml-auto shrink-0 flex items-center gap-1").children(
    WorktreeGitBadgeNoDeps(h, {
      key: `sidebar-git:${entry.path}`,
      props: { path: entry.path, connected, variant: "sidebar" },
    }),
    entry.approvalCount > 0 &&
      h.span
        .class(badgeClass("approval"))
        .children(approvalsLabel(entry.approvalCount)),
    entry.runningCount > 0 &&
      h.span
        .class(badgeClass("running"))
        .children("実行中"),
    entry.deleting &&
      h.span
        .class(badgeClass("idle"))
        .children("削除中…"),
  ),
]
