import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { PermissionMode, ProviderKind, ProviderPermissionModes } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { AdeEvents } from "./AdeEvents"
import { PickDirectory, StartThread } from "./Commands"
import { LiveWorkspace } from "./LiveWorkspace"
import { badgeToneStyle, sharedStyles } from "./sharedStyles"
import { ThreadPanel } from "./ThreadPanel"
import { colors, fonts } from "./tokens.stylex"
import {
  basenameOf,
  orderedThreads,
  parsePermissionMode,
  parseProviderKind,
  permissionModeOptionsFor,
  providerLabel,
  providerOptions,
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
  newThreadForm: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    paddingBlock: 14,
    paddingInline: 16,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  fieldLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  cwdRow: {
    display: "flex",
    gap: 6,
  },
  formError: {
    margin: 0,
    fontSize: 12,
    color: colors.dangerText,
  },
  threadList: {
    flex: 1,
    overflowY: "auto",
    padding: 8,
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  threadListEmpty: {
    marginBlock: 12,
    marginInline: 8,
    fontSize: 12,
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
    paddingBlock: 9,
    paddingInline: 10,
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
  threadItemName: {
    fontWeight: 600,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  threadItemCwd: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    color: colors.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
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
})

const connToneStyles = {
  connected: styles.connConnected,
  connecting: styles.connConnecting,
  reconnecting: styles.connConnecting,
  offline: styles.connOffline,
} as const

export const AppMessage = UiSchema.TaggedEnum({
  UpdatedProvider: { provider: ProviderKind },
  UpdatedCwd: { value: Schema.String },
  UpdatedModel: { value: Schema.String },
  UpdatedPermissionMode: { permissionMode: PermissionMode },
  ClickedBrowse: {},
  SucceededPickDirectory: { path: Schema.NullOr(Schema.String) },
  SubmittedNewThread: {},
  SucceededStartThread: { threadId: Schema.String },
  FailedStartThread: { message: Schema.String },
  SelectedThread: { threadId: Schema.String },
})

const activeThreadId = (
  selectedThreadId: string | null,
  workspaceResult: AsyncResult.AsyncResult<WorkspaceState, never>,
): string | null => {
  if (selectedThreadId !== null) return selectedThreadId
  if (!AsyncResult.isSuccess(workspaceResult)) return null
  return orderedThreads(workspaceResult.value)[0]?.threadId ?? null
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
  props: Schema.Struct({ initialCwd: Schema.String }),
  model: Schema.Struct({
    provider: ProviderKind,
    cwd: Schema.String,
    model: Schema.String,
    permissionMode: PermissionMode,
    selectedThreadId: Schema.NullOr(Schema.String),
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
      }
    }
    const workspace = workspaceResult.value
    const connected = !workspaceResult.waiting
    const currentId = activeThreadId($.model.selectedThreadId, workspaceResult)
    const keys = rememberThreads($.model.visitedThreadIds, currentId).filter((id) => workspace.threads.has(id))
    return {
      panels: Component.childMany(ThreadPanel, {
        keys,
        props: (id) => ({
          thread: workspace.threads.get(id)!,
          connected,
        }),
      }),
    }
  },
}).make({
  init: ($) => ({
    provider: "claude" as const,
    cwd: $.props.initialCwd,
    model: "",
    permissionMode: "default" as const,
    selectedThreadId: null,
    visitedThreadIds: [],
    error: null,
  }),
  update: {
    UpdatedProvider: ($, { provider }) =>
      $.evolve({
        provider,
        permissionMode: (current) =>
          ProviderPermissionModes[provider].includes(current) ? current : "default",
      }),
    UpdatedCwd: ($, { value }) => $.evolve({ cwd: value }),
    UpdatedModel: ($, { value }) => $.evolve({ model: value }),
    UpdatedPermissionMode: ($, { permissionMode }) => $.evolve({ permissionMode }),
    ClickedBrowse: ($) =>
      $.run(Command.map(PickDirectory.make(), (path) => AppMessage.SucceededPickDirectory({ path }))),
    SucceededPickDirectory: ($, { path }) => path !== null ? $.evolve({ cwd: path, error: null }) : $.model,
    SubmittedNewThread: ($) => {
      const cwd = $.model.cwd.trim()
      if (cwd === "") {
        return $.evolve({ error: "Working directory is required." })
      }
      const modelValue = $.model.model.trim()
      return $.evolve({ error: null }).run(
        StartThread.make({
          provider: $.model.provider,
          cwd,
          model: modelValue === "" ? null : modelValue,
          permissionMode: $.model.permissionMode,
        }).pipe(
          Command.match({
            onSuccess: ({ threadId }) => AppMessage.SucceededStartThread({ threadId }),
            onFailure: (err) => AppMessage.FailedStartThread({ message: err.message }),
          }),
        ),
      )
    },
    SucceededStartThread: ($, { threadId }) => {
      const prevId = activeThreadId($.model.selectedThreadId, $.queries.workspace)
      return $.evolve({
        selectedThreadId: threadId,
        visitedThreadIds: (visited) => rememberThreads(visited, prevId, threadId),
        error: null,
      })
    },
    FailedStartThread: ($, { message }) => $.evolve({ error: message }),
    SelectedThread: ($, { threadId }) => {
      const prevId = activeThreadId($.model.selectedThreadId, $.queries.workspace)
      return $.evolve({
        selectedThreadId: threadId,
        visitedThreadIds: (visited) => rememberThreads(visited, prevId, threadId),
      })
    },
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

    const threads = AsyncResult.isSuccess(workspaceResult)
      ? orderedThreads(workspaceResult.value)
      : []
    const activeId = activeThreadId(model.selectedThreadId, workspaceResult)
    const browsing = h.isRunning(PickDirectory)
    const starting = h.isRunning(StartThread)

    return h.div.attrs(stylex.attrs(styles.shell)).children(
      h.aside.attrs(stylex.attrs(styles.sidebar)).children(
        h.header.attrs(stylex.attrs(styles.sidebarHeader)).children(
          h.h1.attrs(stylex.attrs(styles.brand)).children("ade"),
          h.span
            .attr("role", "status")
            .attrs(stylex.attrs(styles.connBadge, connToneStyles[statusTone]))
            .children(statusLabel),
        ),
        h.form.attrs(stylex.attrs(styles.newThreadForm)).on("submit", AppMessage.SubmittedNewThread()).children(
          h.div.attrs(stylex.attrs(styles.field)).children(
            h.label.attr("for", "cwd-input").attrs(stylex.attrs(styles.fieldLabel)).children("Working directory"),
            h.div.attrs(stylex.attrs(styles.cwdRow)).children(
              h.input
                .attrs({ id: "cwd-input", type: "text", placeholder: "/path/to/repo" })
                .attrs(stylex.attrs(sharedStyles.input))
                .value(model.cwd)
                .on("input", ({ value }) => AppMessage.UpdatedCwd({ value })),
              h.button
                .attr("type", "button")
                .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary))
                .disabled(browsing)
                .on("click", AppMessage.ClickedBrowse())
                .children("Browse"),
            ),
          ),
          h.div.attrs(stylex.attrs(styles.field)).children(
            h.label.attr("for", "provider-input").attrs(stylex.attrs(styles.fieldLabel)).children("Provider"),
            h.select
              .attr("id", "provider-input")
              .attrs(stylex.attrs(sharedStyles.select))
              .value(model.provider)
              .on("change", ({ value }) => AppMessage.UpdatedProvider({ provider: parseProviderKind(value) }))
              .children(
                providerOptions.map((opt) =>
                  h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                ),
              ),
          ),
          h.div.attrs(stylex.attrs(styles.field)).children(
            h.label.attr("for", "model-input").attrs(stylex.attrs(styles.fieldLabel)).children("Model (optional)"),
            h.input
              .attrs({ id: "model-input", type: "text", placeholder: "default" })
              .attrs(stylex.attrs(sharedStyles.input))
              .value(model.model)
              .on("input", ({ value }) => AppMessage.UpdatedModel({ value })),
          ),
          h.div.attrs(stylex.attrs(styles.field)).children(
            h.label
              .attr("for", "permission-mode-input")
              .attrs(stylex.attrs(styles.fieldLabel))
              .children("Permission mode"),
            h.select
              .attr("id", "permission-mode-input")
              .attrs(stylex.attrs(sharedStyles.select))
              .value(model.permissionMode)
              .on("change", ({ value }) =>
                AppMessage.UpdatedPermissionMode({ permissionMode: parsePermissionMode(value) })
              )
              .children(
                permissionModeOptionsFor(model.provider).map((opt) =>
                  h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                ),
              ),
          ),
          h.button
            .attr("type", "submit")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary, sharedStyles.btnBlock))
            .disabled(!connected || model.cwd.trim() === "" || starting)
            .children(starting ? "Starting…" : "Start Thread"),
          model.error !== null &&
            h.p.attr("role", "alert").attrs(stylex.attrs(styles.formError)).children(model.error),
        ),
        h.nav.attr("aria-label", "Threads").attrs(stylex.attrs(styles.threadList)).children(
          threads.length === 0
            ? h.p.attrs(stylex.attrs(styles.threadListEmpty)).children(
              connected ? "No threads yet." : "Waiting for server…",
            )
            : threads.map((thread) =>
              h.button
                .key(thread.threadId)
                .attr("type", "button")
                .attr("aria-current", activeId === thread.threadId ? "true" : undefined)
                .attrs(stylex.attrs(styles.threadItem, activeId === thread.threadId && styles.threadItemActive))
                .on("click", AppMessage.SelectedThread({ threadId: thread.threadId }))
                .children(
                  h.div.attrs(stylex.attrs(styles.threadItemRow)).children(
                    h.span.attrs(stylex.attrs(styles.threadItemName)).children(basenameOf(thread.cwd)),
                    h.span
                      .attrs(stylex.attrs(sharedStyles.badge, badgeToneStyle(thread.status)))
                      .children(thread.status),
                  ),
                  h.div.attrs(stylex.attrs(styles.threadItemRow)).children(
                    h.span.attrs(stylex.attrs(styles.threadItemCwd)).children(thread.cwd),
                    h.span
                      .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeProvider))
                      .children(providerLabel(thread.provider)),
                    thread.pendingApprovals.length > 0 &&
                      h.span
                        .attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval))
                        .children(
                          `${thread.pendingApprovals.length} approval${thread.pendingApprovals.length > 1 ? "s" : ""}`,
                        ),
                  ),
                )
            ),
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
          onSuccess: ({ value: workspace }) => {
            const activeThread = activeId !== null ? workspace.threads.get(activeId) : undefined
            if (activeThread !== undefined) {
              return h.children.panels(activeThread.threadId, {
                fallback: () => renderEmptyState(h, "Panel error", "Could not render this thread.", true),
              })
            }
            if (activeId !== null) {
              return renderEmptyState(h, "Starting thread…", "Waiting for session initialization.")
            }
            return renderEmptyState(h, "Ready", "Start a new thread from the sidebar to begin.")
          },
        }),
      ),
    )
  },
})

const AppDomainLive = Layer.mergeAll(
  LiveWorkspace.layer.pipe(Layer.provide(AdeEvents.layer)),
  StartThread.layer.pipe(Layer.provide(AdeClient.layer)),
  PickDirectory.layer,
)

export const App = AppNoDeps.pipe(Component.provide(AppDomainLive))
