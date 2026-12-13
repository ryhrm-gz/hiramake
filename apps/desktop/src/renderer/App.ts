import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { normalizeCwd } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { AdeEvents } from "./AdeEvents"
import { AddProject, PickDirectory, RemoveProject } from "./Commands"
import { LiveWorkspace } from "./LiveWorkspace"
import { NewThreadPanel } from "./NewThreadPanel"
import { badgeToneStyle, sharedStyles } from "./sharedStyles"
import { ThreadPanel } from "./ThreadPanel"
import { colors, fonts } from "./tokens.stylex"
import {
  basenameOf,
  orderedProjects,
  orderedVisibleThreads,
  projectDisambiguator,
  projectPendingApprovalCount,
  providerLabel,
  threadsForProject,
  threadTitle,
  type WorkspaceState,
} from "./WorkspaceState"

const styles = stylex.create({
  shell: {
    display: "flex",
    height: "100vh",
    overflow: "hidden",
    backgroundColor: colors.bgApp,
    color: colors.textPrimary,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 1.5,
  },
  sidebar: {
    width: 290,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    backgroundColor: colors.bgSidebar,
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: colors.border,
    overflow: "hidden",
  },
  sidebarHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBlock: 14,
    paddingInline: 16,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  brand: {
    margin: 0,
    fontSize: 16,
    fontWeight: 700,
    letterSpacing: "0.02em",
  },
  connBadge: {
    fontSize: 11,
    fontWeight: 600,
    paddingBlock: 2,
    paddingInline: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
  },
  connConnected: {
    color: colors.success,
    backgroundColor: colors.successBg,
    borderColor: colors.successBorder,
  },
  connConnecting: {
    color: colors.warning,
    backgroundColor: colors.warningBg,
    borderColor: colors.warningBorder,
  },
  connOffline: {
    color: colors.danger,
    backgroundColor: colors.dangerBg,
    borderColor: colors.dangerBorder,
  },
  projectsBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBlock: 10,
    paddingInline: 14,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  projectsTitle: {
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: colors.textSecondary,
  },
  addProjectBtn: {
    paddingBlock: 4,
    paddingInline: 10,
    fontSize: 12,
  },
  sidebarAlert: {
    marginTop: 8,
    marginInline: 8,
    marginBottom: 0,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: 6,
    backgroundColor: colors.dangerBgSoft,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    fontSize: 12,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  btnClose: {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    color: "inherit",
    fontSize: 14,
    lineHeight: 1,
    cursor: "pointer",
    paddingBlock: 0,
    paddingInline: 4,
  },
  projectTree: {
    flex: 1,
    overflowY: "auto",
    padding: 8,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  treeEmpty: {
    marginBlock: 12,
    marginInline: 8,
    fontSize: 12,
    color: colors.textMuted,
  },
  projectGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  projectRow: {
    display: "flex",
    alignItems: "center",
    gap: 4,
  },
  projectToggleBtn: {
    flex: 1,
    minWidth: 0,
    textAlign: "left",
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textPrimary,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: 6,
    paddingBlock: 6,
    paddingInline: 8,
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    gap: 6,
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  projectChevron: {
    flexShrink: 0,
    width: 12,
    fontSize: 11,
    color: colors.textMuted,
  },
  projectLabelGroup: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
  projectName: {
    fontWeight: 600,
    fontSize: 13,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  projectPathHint: {
    fontSize: 10,
    color: colors.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  projectActions: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  projectActionBtn: {
    width: 24,
    height: 24,
    padding: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: { default: "transparent", ":hover:enabled": colors.bgSurface },
    color: colors.textSecondary,
    fontFamily: "inherit",
    fontSize: 14,
    lineHeight: 1,
    cursor: { default: "pointer", ":disabled": "not-allowed" },
    opacity: { default: null, ":disabled": 0.45 },
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  projectActionBtnActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.borderFocus,
    color: colors.textPrimary,
  },
  projectThreads: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    paddingLeft: 14,
  },
  projectEmpty: {
    marginBlock: 2,
    marginInline: 8,
    fontSize: 11,
    color: colors.textMuted,
  },
  threadItem: {
    width: "100%",
    textAlign: "left",
    backgroundColor: { default: "transparent", ":hover": colors.bgSurface },
    color: colors.textPrimary,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: 8,
    paddingBlock: 7,
    paddingInline: 9,
    cursor: "pointer",
    display: "flex",
    flexDirection: "column",
    gap: 4,
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
    outlineOffset: { default: null, ":focus-visible": 1 },
  },
  threadItemActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.borderFocus,
  },
  threadItemRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  threadItemTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: 500,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  threadItemMeta: {
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  mainPane: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  emptyState: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    textAlign: "center",
    color: colors.textSecondary,
  },
  emptyStateHeading: {
    marginTop: 0,
    marginInline: 0,
    marginBottom: 8,
    fontSize: 18,
    color: colors.textPrimary,
  },
  emptyStateText: {
    margin: 0,
    maxWidth: 420,
  },
  emptyStateAction: {
    marginTop: 16,
  },
})

const connToneStyles = {
  connected: styles.connConnected,
  connecting: styles.connConnecting,
  reconnecting: styles.connConnecting,
  offline: styles.connOffline,
} as const

const MainView = Schema.Union([
  Schema.TaggedStruct("Auto", {}),
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("NewThread", { projectCwd: Schema.String }),
])
type MainView = typeof MainView.Type

const PendingProject = Schema.Struct({
  cwd: Schema.String,
  seq: Schema.Int,
})
type PendingProject = typeof PendingProject.Type

type ResolvedMainView =
  | { readonly _tag: "Thread"; readonly threadId: string }
  | { readonly _tag: "StartingThread"; readonly threadId: string }
  | { readonly _tag: "NewThread"; readonly projectCwd: string }
  | { readonly _tag: "AddingProject"; readonly projectCwd: string }
  | { readonly _tag: "Empty" }

export const AppMessage = UiSchema.TaggedEnum({
  ClickedAddProject: {},
  CompletedPickDirectory: { path: Schema.NullOr(Schema.String) },
  SucceededAddProject: { cwd: Schema.String, seq: Schema.Int },
  FailedAddProject: { message: Schema.String },
  ClickedRemoveProject: { cwd: Schema.String },
  SucceededRemoveProject: { cwd: Schema.String },
  FailedRemoveProject: { message: Schema.String },
  ToggledProject: { cwd: Schema.String },
  ClickedNewThread: { cwd: Schema.String },
  SelectedThread: { threadId: Schema.String },
  StartedNewThread: { threadId: Schema.String },
  DismissedSidebarError: {},
})

const resolveAutoView = (workspace: WorkspaceState): ResolvedMainView => {
  const firstThread = orderedVisibleThreads(workspace)[0]
  if (firstThread !== undefined) {
    return { _tag: "Thread", threadId: firstThread.threadId }
  }
  const firstProject = orderedProjects(workspace)[0]
  if (firstProject !== undefined) {
    return { _tag: "NewThread", projectCwd: firstProject.cwd }
  }
  return { _tag: "Empty" }
}

const resolveMainView = (
  mainView: MainView,
  pendingProject: PendingProject | null,
  workspace: WorkspaceState,
): ResolvedMainView => {
  switch (mainView._tag) {
    case "Auto":
      return resolveAutoView(workspace)
    case "Thread": {
      const thread = workspace.threads.get(mainView.threadId)
      if (thread === undefined) {
        return { _tag: "StartingThread", threadId: mainView.threadId }
      }
      if (workspace.projects.has(normalizeCwd(thread.cwd))) {
        return { _tag: "Thread", threadId: thread.threadId }
      }
      return resolveAutoView(workspace)
    }
    case "NewThread": {
      const key = normalizeCwd(mainView.projectCwd)
      if (workspace.projects.has(key)) {
        return { _tag: "NewThread", projectCwd: key }
      }
      if (
        pendingProject !== null &&
        normalizeCwd(pendingProject.cwd) === key &&
        workspace.lastSeq < pendingProject.seq
      ) {
        return { _tag: "AddingProject", projectCwd: key }
      }
      return resolveAutoView(workspace)
    }
  }
}

const currentActiveThreadId = (
  mainView: MainView,
  pendingProject: PendingProject | null,
  workspaceResult: AsyncResult.AsyncResult<WorkspaceState, never>,
): string | null => {
  if (!AsyncResult.isSuccess(workspaceResult)) return null
  const resolved = resolveMainView(mainView, pendingProject, workspaceResult.value)
  return resolved._tag === "Thread" ? resolved.threadId : null
}

const rememberThreads = (
  visited: ReadonlyArray<string>,
  ...ids: ReadonlyArray<string | null>
): ReadonlyArray<string> => {
  const next = [...visited]
  for (const id of ids) {
    if (id !== null && !next.includes(id)) {
      next.push(id)
    }
  }
  return next
}

const renderEmptyState = (
  h: Html.H<typeof AppMessage.Type>,
  heading: string,
  description: string,
  isAlert = false,
) =>
  h.div
    .attr("role", isAlert ? "alert" : undefined)
    .attrs(stylex.attrs(styles.emptyState))
    .children(
      h.h2.attrs(stylex.attrs(styles.emptyStateHeading)).children(heading),
      h.p.attrs(stylex.attrs(styles.emptyStateText)).children(description),
    )

export const AppNoDeps = Html.component({
  name: "App",
  model: Schema.Struct({
    mainView: MainView,
    pendingProject: Schema.NullOr(PendingProject),
    collapsedProjects: Schema.Array(Schema.String),
    visitedThreadIds: Schema.Array(Schema.String),
    error: Schema.NullOr(Schema.String),
  }),
  message: AppMessage,
  queries: { workspace: { query: LiveWorkspace, args: () => ({}) } },
  children: ($) => {
    const workspaceResult = $.queries.workspace
    if (!AsyncResult.isSuccess(workspaceResult)) {
      return {
        panels: Component.childMany(ThreadPanel, {
          keys: [],
          props: () => {
            throw new Error("unreachable")
          },
        }),
        newThreads: Component.childMany(NewThreadPanel, {
          keys: [],
          props: () => {
            throw new Error("unreachable")
          },
        }),
      }
    }
    const workspace = workspaceResult.value
    const connected = !workspaceResult.waiting
    const resolved = resolveMainView($.model.mainView, $.model.pendingProject, workspace)
    const currentId = resolved._tag === "Thread" ? resolved.threadId : null
    const panelKeys = rememberThreads($.model.visitedThreadIds, currentId).filter((id) => {
      const thread = workspace.threads.get(id)
      return thread !== undefined && workspace.projects.has(normalizeCwd(thread.cwd))
    })
    const projectKeys = Array.from(workspace.projects.keys())
    return {
      panels: Component.childMany(ThreadPanel, {
        keys: panelKeys,
        props: (id) => ({
          thread: workspace.threads.get(id)!,
          connected,
        }),
      }),
      newThreads: Component.childMany(NewThreadPanel, {
        keys: projectKeys,
        props: (cwd) => ({
          projectCwd: cwd,
          connected,
        }),
        onEmit: {
          Started: ({ threadId }) => AppMessage.StartedNewThread({ threadId }),
        },
      }),
    }
  },
}).make({
  init: () => ({
    mainView: { _tag: "Auto" as const },
    pendingProject: null,
    collapsedProjects: [],
    visitedThreadIds: [],
    error: null,
  }),
  update: {
    ClickedAddProject: ($) => {
      const workspaceResult = $.queries.workspace
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        Command.map(PickDirectory.make(), (path) => AppMessage.CompletedPickDirectory({ path })),
      )
    },
    CompletedPickDirectory: ($, { path }) => {
      if (path === null) return $.model
      return $.evolve({ error: null }).run(
        AddProject.make({ cwd: path }).pipe(
          Command.match({
            onSuccess: ({ cwd, seq }) => AppMessage.SucceededAddProject({ cwd, seq }),
            onFailure: (err) => AppMessage.FailedAddProject({ message: err.message }),
          }),
        ),
      )
    },
    SucceededAddProject: ($, { cwd, seq }) => {
      const normalized = normalizeCwd(cwd) || cwd
      const prevId = currentActiveThreadId($.model.mainView, $.model.pendingProject, $.queries.workspace)
      return $.evolve({
        mainView: { _tag: "NewThread" as const, projectCwd: normalized },
        pendingProject: { cwd: normalized, seq },
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        visitedThreadIds: (visited) => rememberThreads(visited, prevId),
        error: null,
      })
    },
    FailedAddProject: ($, { message }) => $.evolve({ error: message }),
    ClickedRemoveProject: ($, { cwd }) => {
      const workspaceResult = $.queries.workspace
      if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.waiting) {
        return $.model
      }
      return $.evolve({ error: null }).run(
        RemoveProject.make({ cwd }).pipe(
          Command.match({
            onSuccess: (res) => AppMessage.SucceededRemoveProject({ cwd: res.cwd }),
            onFailure: (err) => AppMessage.FailedRemoveProject({ message: err.message }),
          }),
        ),
      )
    },
    SucceededRemoveProject: ($, { cwd }) => {
      const normalized = normalizeCwd(cwd) || cwd
      const workspaceResult = $.queries.workspace
      const currentMain = $.model.mainView
      let resetMain = false
      if (currentMain._tag === "NewThread" && normalizeCwd(currentMain.projectCwd) === normalized) {
        resetMain = true
      } else if (currentMain._tag === "Thread" && AsyncResult.isSuccess(workspaceResult)) {
        const thread = workspaceResult.value.threads.get(currentMain.threadId)
        if (thread === undefined || normalizeCwd(thread.cwd) === normalized) {
          resetMain = true
        }
      }
      return $.evolve({
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        pendingProject: (pending) =>
          pending !== null && normalizeCwd(pending.cwd) === normalized ? null : pending,
        mainView: resetMain ? { _tag: "Auto" as const } : $.model.mainView,
        error: null,
      })
    },
    FailedRemoveProject: ($, { message }) => $.evolve({ error: message }),
    ToggledProject: ($, { cwd }) => {
      const normalized = normalizeCwd(cwd) || cwd
      return $.evolve({
        collapsedProjects: (list) =>
          list.includes(normalized) ? list.filter((item) => item !== normalized) : [...list, normalized],
      })
    },
    ClickedNewThread: ($, { cwd }) => {
      const normalized = normalizeCwd(cwd) || cwd
      const prevId = currentActiveThreadId($.model.mainView, $.model.pendingProject, $.queries.workspace)
      return $.evolve({
        mainView: { _tag: "NewThread" as const, projectCwd: normalized },
        pendingProject: null,
        collapsedProjects: (list) => list.filter((item) => item !== normalized),
        visitedThreadIds: (visited) => rememberThreads(visited, prevId),
        error: null,
      })
    },
    SelectedThread: ($, { threadId }) => {
      const prevId = currentActiveThreadId($.model.mainView, $.model.pendingProject, $.queries.workspace)
      return $.evolve({
        mainView: { _tag: "Thread" as const, threadId },
        pendingProject: null,
        visitedThreadIds: (visited) => rememberThreads(visited, prevId, threadId),
      })
    },
    StartedNewThread: ($, { threadId }) => {
      const prevId = currentActiveThreadId($.model.mainView, $.model.pendingProject, $.queries.workspace)
      return $.evolve({
        mainView: { _tag: "Thread" as const, threadId },
        pendingProject: null,
        visitedThreadIds: (visited) => rememberThreads(visited, prevId, threadId),
      })
    },
    DismissedSidebarError: ($) => $.evolve({ error: null }),
  },
  view: (h, model) => {
    const workspaceResult = h.queries.workspace
    const connected = AsyncResult.isSuccess(workspaceResult) && !workspaceResult.waiting
    const statusLabel = AsyncResult.isInitial(workspaceResult)
      ? "Connecting…"
      : AsyncResult.isFailure(workspaceResult)
      ? "Offline"
      : workspaceResult.waiting
      ? "Reconnecting…"
      : "Connected"
    const statusTone = AsyncResult.isInitial(workspaceResult)
      ? "connecting"
      : AsyncResult.isFailure(workspaceResult)
      ? "offline"
      : workspaceResult.waiting
      ? "reconnecting"
      : "connected"

    const projects = AsyncResult.isSuccess(workspaceResult)
      ? orderedProjects(workspaceResult.value)
      : []
    const resolvedMain: ResolvedMainView = AsyncResult.isSuccess(workspaceResult)
      ? resolveMainView(model.mainView, model.pendingProject, workspaceResult.value)
      : { _tag: "Empty" }
    const activeThreadId = resolvedMain._tag === "Thread" ? resolvedMain.threadId : null
    const picking = h.isRunning(PickDirectory)
    const adding = h.isRunning(AddProject)
    const removing = h.isRunning(RemoveProject)

    return h.div.attrs(stylex.attrs(styles.shell)).children(
      h.aside.attrs(stylex.attrs(styles.sidebar)).children(
        h.header.attrs(stylex.attrs(styles.sidebarHeader)).children(
          h.h1.attrs(stylex.attrs(styles.brand)).children("ade"),
          h.span
            .attr("role", "status")
            .attrs(stylex.attrs(styles.connBadge, connToneStyles[statusTone]))
            .children(statusLabel),
        ),
        h.div.attrs(stylex.attrs(styles.projectsBar)).children(
          h.span.attrs(stylex.attrs(styles.projectsTitle)).children("Projects"),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.addProjectBtn))
            .disabled(!connected || picking || adding)
            .on("click", AppMessage.ClickedAddProject())
            .children(picking || adding ? "Adding…" : "Add project"),
        ),
        model.error !== null &&
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.sidebarAlert)).children(
            h.span(model.error),
            h.button
              .attr("type", "button")
              .attrs(stylex.attrs(styles.btnClose))
              .attr("aria-label", "Dismiss sidebar error")
              .on("click", AppMessage.DismissedSidebarError())
              .children("×"),
          ),
        h.nav.attr("aria-label", "Projects").attrs(stylex.attrs(styles.projectTree)).children(
          projects.length === 0
            ? h.p.attrs(stylex.attrs(styles.treeEmpty)).children(
              connected ? "No projects yet. Select a folder to add one." : "Waiting for server…",
            )
            : projects.map((project) => {
              const collapsed = model.collapsedProjects.includes(project.cwd)
              const projectThreads = AsyncResult.isSuccess(workspaceResult)
                ? threadsForProject(workspaceResult.value, project.cwd)
                : []
              const disambiguator = projectDisambiguator(project, projects)
              const approvalCount = projectPendingApprovalCount(projectThreads)
              const projectName = basenameOf(project.cwd)
              const isNewThreadActive =
                resolvedMain._tag === "NewThread" && resolvedMain.projectCwd === project.cwd

              return h.section.key(project.cwd).attrs(stylex.attrs(styles.projectGroup)).children(
                h.div.attrs(stylex.attrs(styles.projectRow)).children(
                  h.button
                    .attr("type", "button")
                    .attr("aria-expanded", collapsed ? "false" : "true")
                    .attr("title", project.cwd)
                    .attrs(stylex.attrs(styles.projectToggleBtn))
                    .on("click", AppMessage.ToggledProject({ cwd: project.cwd }))
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .attrs(stylex.attrs(styles.projectChevron))
                        .children(collapsed ? "▸" : "▾"),
                      h.span.attrs(stylex.attrs(styles.projectLabelGroup)).children(
                        h.span.attrs(stylex.attrs(styles.projectName)).children(projectName),
                        disambiguator !== null &&
                          h.span.attrs(stylex.attrs(styles.projectPathHint)).children(disambiguator),
                      ),
                      collapsed &&
                        approvalCount > 0 &&
                        h.span
                          .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval))
                          .children(`${approvalCount} approval${approvalCount > 1 ? "s" : ""}`),
                    ),
                  h.div.attrs(stylex.attrs(styles.projectActions)).children(
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `New thread in ${projectName}`)
                      .attr("title", "New thread")
                      .attr("aria-current", isNewThreadActive ? "page" : undefined)
                      .attrs(
                        stylex.attrs(
                          styles.projectActionBtn,
                          isNewThreadActive && styles.projectActionBtnActive,
                        ),
                      )
                      .on("click", AppMessage.ClickedNewThread({ cwd: project.cwd }))
                      .children("+"),
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `Remove project ${projectName}`)
                      .attr("title", "Remove project")
                      .attrs(stylex.attrs(styles.projectActionBtn))
                      .disabled(!connected || removing)
                      .on("click", AppMessage.ClickedRemoveProject({ cwd: project.cwd }))
                      .children("×"),
                  ),
                ),
                !collapsed &&
                  h.div.attrs(stylex.attrs(styles.projectThreads)).children(
                    projectThreads.length === 0
                      ? h.p.attrs(stylex.attrs(styles.projectEmpty)).children("No threads yet")
                      : projectThreads.map((thread) =>
                        h.button
                          .key(thread.threadId)
                          .attr("type", "button")
                          .attr("aria-current", activeThreadId === thread.threadId ? "true" : undefined)
                          .attrs(
                            stylex.attrs(
                              styles.threadItem,
                              activeThreadId === thread.threadId && styles.threadItemActive,
                            ),
                          )
                          .on("click", AppMessage.SelectedThread({ threadId: thread.threadId }))
                          .children(
                            h.div.attrs(stylex.attrs(styles.threadItemRow)).children(
                              h.span.attrs(stylex.attrs(styles.threadItemTitle)).children(threadTitle(thread)),
                              h.span
                                .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(thread.status)))
                                .children(thread.status),
                            ),
                            h.div.attrs(stylex.attrs(styles.threadItemMeta)).children(
                              h.span
                                .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeProvider))
                                .children(providerLabel(thread.provider)),
                              thread.pendingApprovals.length > 0 &&
                                h.span
                                  .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval))
                                  .children(
                                    `${thread.pendingApprovals.length} approval${
                                      thread.pendingApprovals.length > 1 ? "s" : ""
                                    }`,
                                  ),
                            ),
                          )
                      ),
                  ),
              )
            }),
        ),
      ),
      h.main.attrs(stylex.attrs(styles.mainPane)).children(
        AsyncResult.match(workspaceResult, {
          onInitial: () =>
            renderEmptyState(
              h,
              "Connecting to server",
              "Connecting to the ADE server… Run `bun run dev` if it is not running.",
            ),
          onFailure: () =>
            renderEmptyState(h, "Server unreachable", "Server is not reachable. Run `bun run dev`.", true),
          onSuccess: () => {
            switch (resolvedMain._tag) {
              case "Thread":
                return h.children.panels(resolvedMain.threadId, {
                  fallback: () => renderEmptyState(h, "Panel error", "Could not render this thread.", true),
                })
              case "StartingThread":
                return renderEmptyState(h, "Starting thread…", "Waiting for session initialization.")
              case "NewThread":
                return h.children.newThreads(resolvedMain.projectCwd, {
                  fallback: () =>
                    renderEmptyState(h, "Panel error", "Could not render new thread view.", true),
                })
              case "AddingProject":
                return renderEmptyState(h, "Adding project…", "Waiting for project registration.")
              case "Empty":
                return renderEmptyState(
                  h,
                  "No projects yet",
                  "Select a project folder to start working with threads.",
                ).children(
                  h.button
                    .attr("type", "button")
                    .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary, styles.emptyStateAction))
                    .disabled(!connected || picking || adding)
                    .on("click", AppMessage.ClickedAddProject())
                    .children(picking || adding ? "Adding…" : "Select folder…"),
                )
            }
          },
        }),
      ),
    )
  },
})

const AppDomainLive = Layer.mergeAll(
  LiveWorkspace.layer.pipe(Layer.provide(AdeEvents.layer)),
  AddProject.layer.pipe(Layer.provide(AdeClient.layer)),
  RemoveProject.layer.pipe(Layer.provide(AdeClient.layer)),
  PickDirectory.layer,
)

export const App = AppNoDeps.pipe(Component.provide(AppDomainLive))
