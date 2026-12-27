import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { ProviderKind, type WorkspaceState } from "@hiramake/protocol";
import {
  archivedWorktreeOf,
  historyForWorktree,
  isAtWork,
  isThreadUnread,
  pendingApprovalCount,
  providerLabel,
  threadTitle,
  type WorktreeEntry,
} from "../../state/WorkspaceState";
import { ProviderLogo } from "../icon/ProviderLogo";
import { defineIcon } from "../icon/Icon";
import { CenterState } from "../kit/CenterState";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import trashSvg from "../icon/svg/trash.svg" with { type: "text" };

const TrashIcon = defineIcon(trashSvg, { size: 14 });

const HistoryThreadItem = Schema.Struct({
  threadId: Schema.String,
  provider: ProviderKind,
  title: Schema.String,
  removedBranch: Schema.NullOr(Schema.String),
  approvalCount: Schema.Int,
  unread: Schema.Boolean,
  running: Schema.Boolean,
});
type HistoryThreadItem = typeof HistoryThreadItem.Type;

const ThreadHistoryProps = Schema.Struct({
  items: Schema.Array(HistoryThreadItem),
  /** The thread the chat shows, if it shows one. */
  shownThreadId: Schema.NullOr(Schema.String),
  canDelete: Schema.Boolean,
});
type ThreadHistoryProps = typeof ThreadHistoryProps.Type;

const ThreadHistoryMessage = UiSchema.TaggedEnum({
  ClickedThread: { threadId: Schema.String },
  ClickedDeleteThread: { threadId: Schema.String },
});
type ThreadHistoryMessage = typeof ThreadHistoryMessage.Type;

export const ThreadHistoryEvents = UiSchema.TaggedEnum({
  OpenedThread: { threadId: Schema.String },
  ClickedDelete: { threadId: Schema.String },
});

type H = Html.H<ThreadHistoryMessage>;

/** Derives compact summary props so text streaming does not re-render the history. */
export const buildThreadHistoryProps = (
  workspace: WorkspaceState,
  entry: WorktreeEntry,
  { watchedThread, ...state }: Pick<ThreadHistoryProps, "shownThreadId" | "canDelete"> & {
    /** The thread the user has before them. */
    readonly watchedThread: string | null;
  },
): ThreadHistoryProps => ({
  items: historyForWorktree(workspace, entry).map((thread) => ({
    threadId: thread.threadId,
    provider: thread.provider,
    title: threadTitle(thread),
    removedBranch: archivedWorktreeOf(workspace, thread)?.branch ?? null,
    approvalCount: pendingApprovalCount(workspace, thread),
    unread: isThreadUnread(thread, watchedThread),
    running: isAtWork(thread),
  })),
  ...state,
});

/**
 * Every thread of the worktree, to open again in a tab of the chat or to delete.
 *
 * ```
 * section
 * └─ CenterState (no threads) | ul
 *    └─ HistoryRow (one per thread)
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
    ClickedDeleteThread: ($, { threadId }) => $.emit(ThreadHistoryEvents.ClickedDelete({ threadId })),
  },
  view: (h) => {
    const { items, shownThreadId, canDelete } = h.props;
    return h.section
      .attr("aria-label", "スレッド履歴")
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        items.length === 0
          ? CenterState(h, { text: "この Worktree にはまだスレッドがありません" })
          : h.ul
              .class("flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-px")
              .children(
                items.map((item) => HistoryRow(h, item, { shown: item.threadId === shownThreadId, canDelete })),
              ),
      );
  },
});

/**
 * ```
 * li
 * ├─ button  OpenThreadButton
 * └─ button  DeleteThreadButton, over the status on hover
 * ```
 */
const HistoryRow = (
  h: H,
  item: HistoryThreadItem,
  { shown, canDelete }: { readonly shown: boolean; readonly canDelete: boolean },
) =>
  h.li
    .key(item.threadId)
    .class("group/thread relative flex items-center rounded-lg", shown ? "bg-ui" : "hover:bg-bg-2")
    .children(OpenThreadButton(h, item, shown), DeleteThreadButton(h, item, canDelete));

/** `button`: provider logo, title, the deleted worktree it was kept from, then how it is. */
const OpenThreadButton = (h: H, item: HistoryThreadItem, shown: boolean) =>
  Button(h, { onPress: ThreadHistoryMessage.ClickedThread({ threadId: item.threadId }) })
    .attr("aria-current", shown ? "true" : undefined)
    .class(
      "flex-1 min-w-0 h-8 flex items-center gap-2 px-2.5 rounded-lg text-left text-sm text-tx cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
    )
    .children(
      ProviderLogo(h, item.provider, { size: "14px", label: providerLabel(item.provider) }),
      h.span.class("flex-1 min-w-24 truncate").children(item.title),
      item.removedBranch !== null &&
        h.span
          .attr("title", "削除された Worktree の履歴（読み取り専用）")
          .class("min-w-0 truncate text-2xs text-tx-2")
          .children(`削除済み Worktree ${item.removedBranch}`),
      HistoryRowStatus(h, item),
    );

/**
 * `span`: how many approvals the thread waits for, that it runs, or a dot while it is unread, making way for the delete
 * button on hover. It keeps that button's room when there is nothing to say.
 */
const HistoryRowStatus = (h: H, item: HistoryThreadItem) =>
  h.span
    .class(
      "shrink-0 min-w-5 flex items-center justify-center text-2xs group-hover/thread:opacity-0 group-has-[[data-delete]:focus-visible]/thread:opacity-0",
      item.approvalCount > 0 ? "text-ye-tx" : "text-bl-tx",
    )
    .children(
      item.approvalCount > 0
        ? `承認待ち ${item.approvalCount}`
        : item.running
          ? "実行中"
          : item.unread && h.span.attrs({ role: "img", "aria-label": "未読" }).class("size-1.75 rounded-full bg-ye"),
    );

const DeleteThreadButton = (h: H, item: HistoryThreadItem, enabled: boolean) =>
  withTip(h, {
    key: `delete:${item.threadId}`,
    label: "スレッドを削除",
    trigger: Button(h, {
      props: { disabled: !enabled },
      onPress: ThreadHistoryMessage.ClickedDeleteThread({ threadId: item.threadId }),
    })
      .attr("aria-label", `スレッド ${item.title} を削除`)
      .attr("data-delete", "")
      .class(iconButtonClass(), "absolute right-1 opacity-0 focus-visible:opacity-100 group-hover/thread:opacity-100")
      .children(TrashIcon(h)),
  });
