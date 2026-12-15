import { Layer, Schema } from "effect"
import { Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AgentSettings, ProviderCatalogEntry } from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { InterruptThread, RespondToApproval, SendTurn, SetEffort, SetModel } from "../../services/Commands"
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
import { badgeClass } from "../kit/lib/styles"

type H = Html.H<ThreadPanelMessage>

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
 * section panel
 * ├─ ThreadHeader
 * ├─ ThreadTimeline
 * ├─ section approvals-panel  h.children.approvals(...) (while approvals are pending)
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
    return h.section.class("flex-1 min-h-0 flex flex-col").children(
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
          .class("py-2.5 px-5 border-t border-ui bg-ye-bg flex flex-col gap-2.5 max-h-[55vh] overflow-y-auto")
          .children(thread.pendingApprovals.map((a) => h.children.approvals(a.requestId))),
      model.error !== null && ThreadAlert(h, model.error),
      h.props.archived === true ? ArchivedNotice(h) : h.children.composer(),
    )
  },
})

/** `header`: directory, provider · model · effort, and the status badge. */
const ThreadHeader = (h: H, props: { readonly thread: ThreadState; readonly providerCatalog?: ProviderCatalogEntry | null | undefined }) => {
  const { thread } = props
  return h.header.class("flex items-center justify-between gap-4 py-3 px-5 border-b border-ui bg-bg").children(
    h.div.class("min-w-0").children(
      h.h2.class("text-md font-semibold").children(basenameOf(thread.cwd)),
      h.div.class("flex items-center gap-1.5 text-xs text-tx-2 truncate").children(
        h.span(thread.cwd),
        h.span("·"),
        h.span.attr("data-testid", "thread-provider").children(ProviderName(h, thread.provider)),
        h.span("·"),
        h.span(modelDisplayName(thread.model, props.providerCatalog) ?? "initializing…"),
        thread.effort !== null && h.span("·"),
        thread.effort !== null && h.span(effortLabel(thread.effort)),
      ),
    ),
    h.div.class("flex items-center gap-2.5 shrink-0").children(
      h.span.class(badgeClass(thread.status)).children(thread.status),
    ),
  )
}

/** `div`: the last action's error, dismissable. */
const ThreadAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("mx-5 mb-2 py-2 px-3 rounded-md bg-re-bg border border-re-ui text-re-tx flex items-center justify-between gap-3").children(
    h.span(error),
    Button(h, { onPress: ThreadPanelMessage.DismissedError() })
      .class("text-lg leading-none cursor-pointer px-1")
      .attr("aria-label", "Dismiss error")
      .children("×"),
  )

/** Takes the composer's place once the thread's worktree is deleted. */
const ArchivedNotice = (h: H) =>
  h.p.attr("role", "note").class("py-3.5 px-5 border-t border-ui bg-bg text-tx-2 text-sm").children(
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
