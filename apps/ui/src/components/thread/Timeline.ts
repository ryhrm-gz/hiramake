import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { ProviderKind } from "@hiramake/protocol";
import { LiveThread } from "../../state/LiveThread";
import { TimelineItem } from "../../state/Timeline";
import { CenterState, LoadingState } from "../kit/CenterState";
import { ActivityGroup } from "./ActivityGroup";
import { isActiveEntry, type TimelineEntry, timelineEntries } from "./lib/activity";
import { threadColumnClass } from "./lib/styles";
import { TimelineItemView } from "./TimelineItem";

/** The end of the timeline, scrolled into view when an item or approval arrives. */
export const TimelineEnd = Html.ref("TimelineEnd", "div");

export const TimelineListMessage = UiSchema.TaggedEnum({
  AppendedTimeline: {},
});

const scrollToEnd = Command.asNoop(HtmlCommand.ScrollIntoView.make({ ref: TimelineEnd, options: { block: "end" } }));

/**
 * The thread's items, opened at the last one and kept there as more come. What the agent does between two messages is
 * one entry, which grows in place: a new step in it scrolls nothing, so the user can read an open one while it runs.
 *
 * ```
 * div timeline
 * └─ div column
 *    ├─ TimelineItemView | ActivityGroup (one per entry) | div timeline-empty
 *    └─ div timeline-end  TimelineEnd
 * ```
 */
export const TimelineList = Html.component({
  name: "TimelineList",
  props: Schema.Struct({
    items: Schema.Array(TimelineItem),
    provider: ProviderKind,
    cwd: Schema.String,
    pendingApprovalsCount: Schema.Int,
    /** The turn that runs in the thread, if one does. */
    activeTurnId: Schema.NullOr(Schema.String),
  }),
  model: Schema.Null,
  message: TimelineListMessage,
}).make({
  init: ($) => ($.props.items.length === 0 ? null : $.set(null).run(scrollToEnd)),
  onPropsChange: (props, prev) =>
    timelineEntries(props.items).length > timelineEntries(prev.items).length ||
    props.pendingApprovalsCount > prev.pendingApprovalsCount
      ? TimelineListMessage.AppendedTimeline()
      : undefined,
  update: {
    AppendedTimeline: ($) => $.run(scrollToEnd),
  },
  view: (h) =>
    h.div.class("flex-1 min-h-0 overflow-y-auto mask-b-from-[calc(100%-20px)]").children(
      h.div.class("flex flex-col gap-2.5 pt-3 pb-6", threadColumnClass).children(
        h.props.items.length === 0
          ? h.div
              .class("px-2 py-6 text-sm text-tx-2")
              .children("下の入力欄からメッセージを送って作業を開始してください。")
          : timelineEntries(h.props.items).map((entry, index, entries) =>
              TimelineEntryView(h, entry, {
                provider: h.props.provider,
                cwd: h.props.cwd,
                active: isActiveEntry(entry, index === entries.length - 1, h.props.activeTurnId),
              }),
            ),
        h.div.ref(TimelineEnd).class("h-px shrink-0"),
      ),
    ),
});

/** Follows the thread while it is on screen: `TimelineList` once its items are loaded. */
export const ThreadTimeline = Html.component({
  name: "ThreadTimeline",
  props: Schema.Struct({
    threadId: Schema.String,
    provider: ProviderKind,
    cwd: Schema.String,
    pendingApprovalsCount: Schema.Int,
    /** The turn that runs in the thread, if one does. */
    activeTurnId: Schema.NullOr(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    items: { query: LiveThread, args: ({ props }) => ({ threadId: props.threadId }) },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.items, {
      onInitial: () => LoadingState(h, "会話を読み込み中…"),
      onFailure: () => CenterState(h, { text: "会話を読み込めませんでした。", alert: true }),
      onSuccess: ({ value: items }) =>
        TimelineList(h, {
          props: {
            items,
            provider: h.props.provider,
            cwd: h.props.cwd,
            pendingApprovalsCount: h.props.pendingApprovalsCount,
            activeTurnId: h.props.activeTurnId,
          },
        }),
    }),
});

/** An item by itself, or a run of activity folded into a line. */
const TimelineEntryView = <M>(
  h: Html.H<M>,
  entry: TimelineEntry,
  { provider, cwd, active }: { readonly provider: ProviderKind; readonly cwd: string; readonly active: boolean },
) =>
  entry._tag === "Single"
    ? TimelineItemView(h, { key: entry.id, props: { item: entry.item, provider, cwd } })
    : ActivityGroup(h, {
        key: entry.id,
        props: { items: entry.items, startedAt: entry.startedAt, active, provider, cwd },
      });
