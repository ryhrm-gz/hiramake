import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { ProviderKind } from "@ade/protocol"
import {
  archivedWorktreeOf,
  historyForWorktree,
  providerLabel,
  ThreadStatus,
  threadStatusLabel,
  threadTitle,
  type WorkspaceState,
  type WorktreeEntry,
} from "../../state/WorkspaceState"
import { ProviderLogo } from "../icon/ProviderLogo"
import { CenterState } from "../kit/CenterState"
import { approvalsLabel } from "./lib/labels"

const HistoryThreadItem = Schema.Struct({
  threadId: Schema.String,
  provider: ProviderKind,
  title: Schema.String,
  removedBranch: Schema.NullOr(Schema.String),
  approvalCount: Schema.Int,
  status: ThreadStatus,
})
type HistoryThreadItem = typeof HistoryThreadItem.Type

const ThreadHistoryProps = Schema.Struct({
  items: Schema.Array(HistoryThreadItem),
  /** The thread the chat shows, if it shows one. */
  shownThreadId: Schema.NullOr(Schema.String),
})
type ThreadHistoryProps = typeof ThreadHistoryProps.Type

const ThreadHistoryMessage = UiSchema.TaggedEnum({
  ClickedThread: { threadId: Schema.String },
})
type ThreadHistoryMessage = typeof ThreadHistoryMessage.Type

export const ThreadHistoryEvents = UiSchema.TaggedEnum({
  OpenedThread: { threadId: Schema.String },
})

type H = Html.H<ThreadHistoryMessage>

/** Derives compact summary props so text streaming does not re-render the history. */
export const buildThreadHistoryProps = (
  workspace: WorkspaceState,
  entry: WorktreeEntry,
  shownThreadId: string | null,
): ThreadHistoryProps => ({
  items: historyForWorktree(workspace, entry).map((thread) => ({
    threadId: thread.threadId,
    provider: thread.provider,
    title: threadTitle(thread),
    removedBranch: archivedWorktreeOf(workspace, thread)?.branch ?? null,
    approvalCount: thread.pendingApprovals.length,
    status: thread.status,
  })),
  shownThreadId,
})

/**
 * Every thread of the worktree, to open again in a tab of the chat.
 *
 * ```
 * section
 * └─ CenterState (no threads) | ul
 *    └─ li  HistoryRow (one per thread)
 * ```
 */
export const ThreadHistory = Html.component({
  name: "ThreadHistory",
  props: ThreadHistoryProps,
  model: Schema.Struct({}),
  message: ThreadHistoryMessage,
  events: ThreadHistoryEvents,
}).make({
  init: () => ({}),
  update: {
    ClickedThread: ($, { threadId }) => $.emit(ThreadHistoryEvents.OpenedThread({ threadId })),
  },
  view: (h) => {
    const { items, shownThreadId } = h.props
    return h.section.attr("aria-label", "スレッド履歴").class("flex-1 min-h-0 flex flex-col overflow-hidden").children(
      items.length === 0
        ? CenterState(h, { text: "この Worktree にはまだスレッドがありません" })
        : h.ul.class("flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-px").children(
          items.map((item) => h.li.key(item.threadId).children(HistoryRow(h, item, item.threadId === shownThreadId))),
        ),
    )
  },
})

/** `button`: provider logo, title, the deleted worktree it was kept from, then its approvals or status. */
const HistoryRow = (h: H, item: HistoryThreadItem, shown: boolean) =>
  Button(h, { onPress: ThreadHistoryMessage.ClickedThread({ threadId: item.threadId }) })
    .attr("aria-current", shown ? "true" : undefined)
    .class(
      "w-full h-8 flex items-center gap-2 px-2.5 rounded-lg text-left text-sm text-tx cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
      shown ? "bg-ui" : "hover:bg-bg-2",
    )
    .children(
      ProviderLogo(h, item.provider, { size: "14px", label: providerLabel(item.provider) }),
      h.span.class("flex-1 min-w-24 truncate").children(item.title),
      item.removedBranch !== null &&
        h.span
          .attr("title", "削除された Worktree の履歴（読み取り専用）")
          .class("min-w-0 truncate text-2xs text-tx-2")
          .children(`削除済み Worktree ${item.removedBranch}`),
      item.approvalCount > 0
        ? h.span.class("shrink-0 text-2xs text-ye-tx").children(approvalsLabel(item.approvalCount))
        : h.span
          .class("shrink-0 text-2xs", item.status === "running" ? "text-bl-tx" : "text-tx-2")
          .children(threadStatusLabel(item.status)),
    )
