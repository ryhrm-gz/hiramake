import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { PermissionMode, ProviderKind, ProviderPermissionModes } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { AdeEvents } from "./AdeEvents"
import { PickDirectory, StartThread } from "./Commands"
import { LiveWorkspace } from "./LiveWorkspace"
import { ThreadPanel } from "./ThreadPanel"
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

    return h.div.class("shell").children(
      h.aside.class("sidebar").children(
        h.header.class("sidebar-header").children(
          h.h1.class("brand").children("ade"),
          h.span.attr("role", "status").class("conn-badge", `conn-${statusTone}`).children(statusLabel),
        ),
        h.form.class("new-thread-form").on("submit", AppMessage.SubmittedNewThread()).children(
          h.div.class("field").children(
            h.label.attr("for", "cwd-input").class("field-label").children("Working directory"),
            h.div.class("cwd-row").children(
              h.input
                .attrs({ id: "cwd-input", type: "text", placeholder: "/path/to/repo" })
                .class("input")
                .value(model.cwd)
                .on("input", ({ value }) => AppMessage.UpdatedCwd({ value })),
              h.button
                .attr("type", "button")
                .class("btn", "btn-secondary")
                .disabled(browsing)
                .on("click", AppMessage.ClickedBrowse())
                .children("Browse"),
            ),
          ),
          h.div.class("field").children(
            h.label.attr("for", "provider-input").class("field-label").children("Provider"),
            h.select
              .attr("id", "provider-input")
              .class("select")
              .value(model.provider)
              .on("change", ({ value }) => AppMessage.UpdatedProvider({ provider: parseProviderKind(value) }))
              .children(
                providerOptions.map((opt) =>
                  h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                ),
              ),
          ),
          h.div.class("field").children(
            h.label.attr("for", "model-input").class("field-label").children("Model (optional)"),
            h.input
              .attrs({ id: "model-input", type: "text", placeholder: "default" })
              .class("input")
              .value(model.model)
              .on("input", ({ value }) => AppMessage.UpdatedModel({ value })),
          ),
          h.div.class("field").children(
            h.label.attr("for", "permission-mode-input").class("field-label").children("Permission mode"),
            h.select
              .attr("id", "permission-mode-input")
              .class("select")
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
            .class("btn", "btn-primary", "btn-block")
            .disabled(!connected || model.cwd.trim() === "" || starting)
            .children(starting ? "Starting…" : "Start Thread"),
          model.error !== null && h.p.attr("role", "alert").class("form-error").children(model.error),
        ),
        h.nav.attr("aria-label", "Threads").class("thread-list").children(
          threads.length === 0
            ? h.p.class("thread-list-empty").children(
              connected ? "No threads yet." : "Waiting for server…",
            )
            : threads.map((thread) =>
              h.button
                .key(thread.threadId)
                .attr("type", "button")
                .attr("aria-current", activeId === thread.threadId ? "true" : undefined)
                .class("thread-item", activeId === thread.threadId && "is-active")
                .on("click", AppMessage.SelectedThread({ threadId: thread.threadId }))
                .children(
                  h.div.class("thread-item-top").children(
                    h.span.class("thread-item-name").children(basenameOf(thread.cwd)),
                    h.span.class("badge", `badge-${thread.status}`).children(thread.status),
                  ),
                  h.div.class("thread-item-bottom").children(
                    h.span.class("thread-item-cwd").children(thread.cwd),
                    h.span.class("badge", "badge-provider").children(providerLabel(thread.provider)),
                    thread.pendingApprovals.length > 0 &&
                      h.span.class("badge", "badge-approval").children(
                        `${thread.pendingApprovals.length} approval${thread.pendingApprovals.length > 1 ? "s" : ""}`,
                      ),
                  ),
                )
            ),
        ),
      ),
      h.main.class("main-pane").children(
        AsyncResult.match(workspaceResult, {
          onInitial: () =>
            h.div.class("empty-state").children(
              h.h2("Connecting to server"),
              h.p("Connecting to the ADE server… Run `bun run dev` if it is not running."),
            ),
          onFailure: () =>
            h.div.attr("role", "alert").class("empty-state").children(
              h.h2("Server unreachable"),
              h.p("Server is not reachable. Run `bun run dev`."),
            ),
          onSuccess: ({ value: workspace }) => {
            const activeThread = activeId !== null ? workspace.threads.get(activeId) : undefined
            if (activeThread !== undefined) {
              return h.children.panels(activeThread.threadId, {
                fallback: () =>
                  h.div.attr("role", "alert").class("empty-state").children(
                    h.h2("Panel error"),
                    h.p("Could not render this thread."),
                  ),
              })
            }
            if (activeId !== null) {
              return h.div.class("empty-state").children(
                h.h2("Starting thread…"),
                h.p("Waiting for session initialization."),
              )
            }
            return h.div.class("empty-state").children(
              h.h2("Ready"),
              h.p("Start a new thread from the sidebar to begin."),
            )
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
