import { Layer, Schema } from "effect"
import { Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AgentSettings, ProviderCatalogEntry } from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { InterruptThread, RespondToApproval, SendTurn, SetEffort, SetModel } from "../../services/Commands"
import "./ThreadPanel.css"
import {
  basenameOf,
  effortLabel,
  modelDisplayName,
  ThreadState,
} from "../../state/WorkspaceState"
import { ProviderName } from "../icon/ProviderLogo"
import { ApprovalCardNoDeps } from "./ApprovalCard"
import { ThreadComposerNoDeps } from "./Composer"
import { ThreadPanelMessage, ThreadPanelModel } from "./lib/ThreadPanelModel"
import { ThreadTimeline } from "./Timeline"

type H = Html.H<ThreadPanelMessage>

const badgeToneClass = (status: "running" | "completed" | "idle" | "error") => `badge-${status}`

const ThreadPanelDef = Html.component({
  name: "ThreadPanel",
  props: Schema.Struct({
    thread: ThreadState,
    connected: Schema.Boolean,
    /** Its worktree was deleted: the history stays readable, but it takes no more messages. */
    archived: Schema.optional(Schema.Boolean),
    agentSettings: Schema.optional(AgentSettings),
    providerCatalog: Schema.optional(Schema.NullOr(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
  }),
  model: ThreadPanelModel,
  message: ThreadPanelMessage,
  children: ($) => ({
    // Bound so drafts, question answers, and in-flight Commands survive tab/worktree switches.
    composer: $.props.archived !== true &&
      Component.child<typeof ThreadComposerNoDeps, ThreadPanelMessage>(ThreadComposerNoDeps, {
        key: "composer",
        props: {
          threadId: $.props.thread.threadId,
          provider: $.props.thread.provider,
          status: $.props.thread.status,
          model: $.props.thread.model,
          effort: $.props.thread.effort,
          connected: $.props.connected,
          ...($.props.agentSettings !== undefined ? { agentSettings: $.props.agentSettings } : {}),
          ...($.props.providerCatalog !== undefined ? { providerCatalog: $.props.providerCatalog } : {}),
          ...($.props.modelsLoading !== undefined ? { modelsLoading: $.props.modelsLoading } : {}),
        },
        onEmit: {
          Failed: ({ message }) => ThreadPanelMessage.FailedAction({ message }),
          ClearedError: () => ThreadPanelMessage.DismissedError(),
        },
      }),
    approvals: Component.childMany<typeof ApprovalCardNoDeps, ThreadPanelMessage>(ApprovalCardNoDeps, {
      keys: $.props.thread.pendingApprovals.map((a) => a.requestId),
      props: (requestId) => ({
        threadId: $.props.thread.threadId,
        cwd: $.props.thread.cwd,
        approval: $.props.thread.pendingApprovals.find((a) => a.requestId === requestId)!,
        connected: $.props.connected,
      }),
      onEmit: {
        Failed: ({ message }) => ThreadPanelMessage.FailedAction({ message }),
        ClearedError: () => ThreadPanelMessage.DismissedError(),
      },
    }),
  }),
})

/**
 * ```
 * section.thread-panel
 * ├─ ThreadHeader
 * ├─ ThreadTimeline
 * ├─ section.thread-approvals-panel  h.children.approvals(...) (while approvals are pending)
 * ├─ ThreadAlert (while there is an error)
 * └─ h.children.composer() | ArchivedNotice
 * ```
 */
export const ThreadPanelNoDeps = ThreadPanelDef.make({
  init: () => ({ error: null }),
  update: {
    FailedAction: ($, { message }) => $.evolve({ error: message }),
    DismissedError: ($) => $.model.error === null ? $.model : $.evolve({ error: null }),
  },
  view: (h, model) => {
    const { thread } = h.props
    return h.section.class("thread-panel").children(
      ThreadHeader(h, h.props),
      ThreadTimeline(h, {
        props: {
          items: thread.items,
          provider: thread.provider,
          cwd: thread.cwd,
          pendingApprovalsCount: thread.pendingApprovals.length,
        },
      }),
      thread.pendingApprovals.length > 0 &&
        h.section
          .attr("aria-label", "Pending approvals")
          .class("thread-approvals-panel")
          .children(thread.pendingApprovals.map((a) => h.children.approvals(a.requestId))),
      model.error !== null && ThreadAlert(h, model.error),
      h.props.archived === true ? ArchivedNotice(h) : h.children.composer(),
    )
  },
})

/** `header.thread-header`: directory, provider · model · effort, and the status badge. */
const ThreadHeader = (h: H, props: { readonly thread: ThreadState; readonly providerCatalog?: ProviderCatalogEntry | null | undefined }) => {
  const { thread } = props
  return h.header.class("thread-header").children(
    h.div.class("thread-title-group").children(
      h.h2.class("thread-title").children(basenameOf(thread.cwd)),
      h.div.class("thread-subtitle").children(
        h.span(thread.cwd),
        h.span("·"),
        h.span.attr("data-testid", "thread-provider").children(ProviderName(h, thread.provider)),
        h.span("·"),
        h.span(modelDisplayName(thread.model, props.providerCatalog) ?? "initializing…"),
        thread.effort !== null && h.span("·"),
        thread.effort !== null && h.span(effortLabel(thread.effort)),
      ),
    ),
    h.div.class("thread-header-actions").children(
      h.span.class("badge", badgeToneClass(thread.status)).children(thread.status),
    ),
  )
}

/** `div.thread-panel-alert`: the last action's error, dismissable. */
const ThreadAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("thread-panel-alert").children(
    h.span(error),
    Button(h, { onPress: ThreadPanelMessage.DismissedError() })
      .class("thread-btn-close")
      .attr("aria-label", "Dismiss error")
      .children("×"),
  )

/** Takes the composer's place once the thread's worktree is deleted. */
const ArchivedNotice = (h: H) =>
  h.p.attr("role", "note").class("thread-archived-notice").children(
    "This thread's worktree was deleted. Its history is read-only.",
  )

export const ThreadPanel = ThreadPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SendTurn.layer,
      InterruptThread.layer,
      RespondToApproval.layer,
      SetModel.layer,
      SetEffort.layer,
    ).pipe(Layer.provide(AdeClient.layer)),
  ),
)
