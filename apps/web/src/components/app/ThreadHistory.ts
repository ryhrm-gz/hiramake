import { DateTime, Effect, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { isAtWork, ProviderKind, type WorkspaceState } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import {
  archivedWorktreeOf,
  historyForWorktree,
  isThreadBeingNamed,
  isThreadUnread,
  pendingApprovalCount,
  providerLabel,
  threadTitle,
  type WorktreeEntry,
} from "../../state/WorkspaceState";
import { ProviderLogo } from "../icon/ProviderLogo";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { CenterState } from "../kit/CenterState";
import { NameText } from "../kit/NameText";
import { agoLabel } from "../kit/lib/agoLabel";
import { iconButtonClass, insetFocusRingClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { type DayGroup, groupByDay } from "./lib/dayGroups";
import questionSvg from "@hiramake/design/icons/question.svg" with { type: "text" };
import trashSvg from "@hiramake/design/icons/trash.svg" with { type: "text" };

const WaitingIcon = defineIcon(questionSvg, { size: 12 });
const TrashIcon = defineIcon(trashSvg, { size: 14 });

const HistoryThreadItem = Schema.Struct({
  threadId: Schema.String,
  provider: ProviderKind,
  title: Schema.String,
  /** A model is making another title for it. */
  naming: Schema.Boolean,
  removedBranch: Schema.NullOr(Schema.String),
  approvalCount: Schema.Int,
  unread: Schema.Boolean,
  /** Its last turn failed. */
  failed: Schema.Boolean,
  running: Schema.Boolean,
  lastActiveAt: Schema.String,
});
type HistoryThreadItem = typeof HistoryThreadItem.Type;

const ThreadHistoryProps = Schema.Struct({
  items: Schema.Array(HistoryThreadItem),
  /** The thread the chat shows, if it shows one. */
  shownThreadId: Schema.NullOr(Schema.String),
  canDelete: Schema.Boolean,
});
type ThreadHistoryProps = typeof ThreadHistoryProps.Type;

export const ThreadHistoryMessage = UiSchema.TaggedEnum({
  Ticked: { now: Schema.String },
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
  {
    watchedThreads,
    language,
    ...state
  }: Pick<ThreadHistoryProps, "shownThreadId" | "canDelete"> & {
    /** The thread the user has before them. */
    readonly watchedThreads: ReadonlyArray<string>;
    readonly language?: Language | undefined;
  },
): ThreadHistoryProps => ({
  items: historyForWorktree(workspace, entry).map((thread) => ({
    threadId: thread.threadId,
    provider: thread.provider,
    title: threadTitle(thread, language),
    naming: isThreadBeingNamed(workspace, thread),
    removedBranch: archivedWorktreeOf(workspace, thread)?.branch ?? null,
    approvalCount: pendingApprovalCount(workspace, thread),
    unread: isThreadUnread(thread, watchedThreads),
    failed: thread.failed,
    running: isAtWork(thread),
    lastActiveAt: thread.lastActiveAt,
  })),
  ...state,
});

/**
 * Every thread of the worktree, by the day it was last at work, to open again in a tab of the chat or to delete.
 * It has its own clock, so only it is drawn again as time passes.
 *
 * ```
 * section
 * └─ CenterState (no threads) | div  scrolls
 *    └─ HistoryGroup (one per span of time)
 * ```
 */
export const ThreadHistory = Html.component({
  name: "ThreadHistory",
  props: ThreadHistoryProps,
  /** `now` is null only until the clock first ticks, right after the start. */
  model: Schema.Struct({ now: Schema.NullOr(Schema.String) }),
  message: ThreadHistoryMessage,
  events: ThreadHistoryEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ now: null }),
  subscriptions: () => [
    Subscription.make(
      "clock",
      Stream.tick("1 minute").pipe(
        Stream.mapEffect(() =>
          Effect.map(DateTime.now, (now) => ThreadHistoryMessage.Ticked({ now: DateTime.formatIso(now) })),
        ),
      ),
    ),
  ],
  update: {
    Ticked: ($, { now }) => $.evolve({ now }),
    ClickedThread: ($, { threadId }) => $.emit(ThreadHistoryEvents.OpenedThread({ threadId })),
    ClickedDeleteThread: ($, { threadId }) => $.emit(ThreadHistoryEvents.ClickedDelete({ threadId })),
  },
  view: (h, { now }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { items, shownThreadId, canDelete } = h.props;
    return h.section
      .attr("aria-label", tr("history.label"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        items.length === 0
          ? CenterState(h, { text: tr("history.empty") })
          : now !== null &&
              h.div.class("flex-1 min-h-0 overflow-y-auto px-2 pb-2").children(
                // What is at work is so today, whenever it began.
                groupByDay(items, (item) => (item.running ? now : item.lastActiveAt), now, lang).map((group) =>
                  HistoryGroup(h, group, { now, shownThreadId, canDelete, lang }),
                ),
              ),
      );
  },
});

interface RowContext {
  readonly now: string;
  readonly shownThreadId: string | null;
  readonly canDelete: boolean;
  readonly lang: Language | undefined;
}

/**
 * ```
 * section
 * ├─ h3  the span of time, which stays at the top while its threads scroll by
 * └─ ul
 *    └─ HistoryRow (one per thread)
 * ```
 */
const HistoryGroup = (h: H, { label, items }: DayGroup<HistoryThreadItem>, context: RowContext) =>
  h.section
    .key(label)
    .attr("aria-label", label)
    .children(
      h.h3.class("sticky top-0 z-1 h-8 flex items-center px-2.5 bg-bg text-xs font-normal text-tx-2").children(label),
      h.ul.class("flex flex-col gap-px pb-2").children(items.map((item) => HistoryRow(h, item, context))),
    );

/**
 * ```
 * li
 * ├─ button  OpenThreadButton
 * └─ button  DeleteThreadButton, over the status on hover, or after it on a touch screen
 * ```
 */
const HistoryRow = (h: H, item: HistoryThreadItem, { now, shownThreadId, canDelete, lang }: RowContext) => {
  const shown = item.threadId === shownThreadId;
  return h.li
    .key(item.threadId)
    .class("group/thread relative flex items-center rounded-lg", shown ? "bg-ui" : "hover:bg-bg-2")
    .children(OpenThreadButton(h, item, shown, now, lang), DeleteThreadButton(h, item, canDelete, lang));
};

/** `button`: provider logo, title, the deleted worktree it was kept from, then how it is. */
const OpenThreadButton = (h: H, item: HistoryThreadItem, shown: boolean, now: string, lang: Language | undefined) => {
  const tr = t(lang);
  return Button(h, { onPress: ThreadHistoryMessage.ClickedThread({ threadId: item.threadId }) })
    .attr("aria-current", shown ? "true" : undefined)
    .class(
      "flex-1 min-w-0 h-8 flex items-center gap-2 px-2.5 rounded-lg text-left text-sm text-tx cursor-pointer",
      insetFocusRingClass,
    )
    .children(
      ProviderLogo(h, item.provider, { size: "14px", label: providerLabel(item.provider) }),
      h.span
        .class("flex-1 min-w-24")
        .children(NameText(h, { key: item.threadId, props: { text: item.title, naming: item.naming } })),
      item.removedBranch !== null &&
        h.span
          .attr("title", tr("history.removedTooltip"))
          .class("min-w-0 truncate text-2xs text-tx-2")
          .children(tr("history.removedBranch", { branch: item.removedBranch })),
      HistoryRowStatus(h, item, now, lang),
    );
};

/**
 * `span`: how many approvals the thread waits for, that it runs, or how long ago it last did, after a dot while it is
 * unread, which is red if its turn failed. It makes way for the delete button on hover.
 */
const HistoryRowStatus = (h: H, item: HistoryThreadItem, now: string, lang: Language | undefined) => {
  const tr = t(lang);
  return h.span
    .class(
      "shrink-0 min-w-5 flex items-center justify-end gap-1.5 text-2xs tabular-nums group-hover/thread:opacity-0 group-has-[[data-delete]:focus-visible]/thread:opacity-0",
      item.approvalCount > 0 ? "text-ye-tx" : "text-tx-2",
    )
    .children(
      ...(item.approvalCount > 0
        ? [WaitingIcon(h).class("text-ye"), tr("history.waitingApproval", { count: item.approvalCount })]
        : item.running
          ? [LoadingIcon(h, { size: 12 }).class("text-cy"), tr("common.running")]
          : [
              item.unread &&
                h.span
                  .attrs({ role: "img", "aria-label": tr(item.failed ? "history.failed" : "history.unread") })
                  .class("size-1.75 rounded-full", item.failed ? "bg-re" : "bg-ye"),
              h.time.attr("datetime", item.lastActiveAt).children(agoLabel(item.lastActiveAt, now, lang)),
            ]),
    );
};

const DeleteThreadButton = (h: H, item: HistoryThreadItem, enabled: boolean, lang: Language | undefined) => {
  const tr = t(lang);
  return withTip(h, {
    key: `delete:${item.threadId}`,
    label: tr("history.deleteThread"),
    trigger: Button(h, {
      props: { disabled: !enabled },
      onPress: ThreadHistoryMessage.ClickedDeleteThread({ threadId: item.threadId }),
    })
      .attr("aria-label", tr("history.deleteThreadNamed", { title: item.title }))
      .attr("data-delete", "")
      .class(
        iconButtonClass(),
        "pointer-fine:absolute pointer-fine:right-1 pointer-fine:opacity-0 focus-visible:opacity-100 group-hover/thread:opacity-100",
      )
      .children(TrashIcon(h)),
  });
};
