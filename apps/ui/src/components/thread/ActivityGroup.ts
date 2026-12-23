import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { ProviderKind } from "@hiramake/protocol";
import { AssistantMessageItem, ThinkingItem, ToolCallItem } from "../../state/Timeline";
import { defineIcon } from "../icon/Icon";
import { type ActivityItem, activityDuration, currentStep, isWithheldThought, summarizeActivity } from "./lib/activity";
import { foldChevronMotionClass, foldContentClass, runningDotClass } from "./lib/styles";
import { TimelineItemView } from "./TimelineItem";
import chevronRightSvg from "@tabler/icons/outline/chevron-right.svg" with { type: "text" };
import chevronUpSvg from "@tabler/icons/outline/chevron-up.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12, strokeWidth: 2 });
const CollapseIcon = defineIcon(chevronUpSvg, { size: 14 });

/** Shown on hover, and turned down while the group is open. */
const chevronClass = `${foldChevronMotionClass} group-hover/activity:opacity-100 group-open/activity:opacity-100 group-open/activity:rotate-90`;

/** The line that opens the group, focused again when the button at the group's end closes it. */
export const ActivityLine = Html.ref("ActivityLine", "summary");

export const ActivityGroupMessage = UiSchema.TaggedEnum({
  ToggledActivity: { open: Schema.Boolean },
  ClickedCollapse: {},
});
export type ActivityGroupMessage = typeof ActivityGroupMessage.Type;

// The end of a long group can be far below its line, so closing it there would leave the user somewhere else.
const returnToLine = Command.asNoop(HtmlCommand.Focus.make({ ref: ActivityLine }));

/**
 * What the agent did between two messages, folded into a line: the step it is on while `active`, and what it did in
 * all once it is over. The steps are drawn only while it is open.
 *
 * ```
 * details activity
 * ├─ summary  CurrentStep | ActivityTotals, then the chevron
 * └─ div steps (while open)
 *    ├─ TimelineItemView (one per item with something to show)
 *    └─ CollapseButton
 * ```
 */
export const ActivityGroup = Html.component({
  name: "ActivityGroup",
  props: Schema.Struct({
    items: Schema.Array(Schema.Union([ThinkingItem, ToolCallItem, AssistantMessageItem])),
    startedAt: Schema.NullOr(Schema.String),
    active: Schema.Boolean,
    provider: ProviderKind,
    cwd: Schema.String,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ActivityGroupMessage,
}).make({
  init: () => ({ open: false }),
  update: {
    ToggledActivity: ($, { open }) => $.evolve({ open }),
    ClickedCollapse: ($) => $.evolve({ open: false }).run(returnToLine),
  },
  view: (h, { open }) => {
    const { items, startedAt, active, provider, cwd } = h.props;
    return h.details
      .attr("data-testid", "activity")
      .class("group/activity", foldContentClass)
      .open(open)
      .on("toggle", ({ open }) => ActivityGroupMessage.ToggledActivity({ open }))
      .children(
        h.summary
          .ref(ActivityLine)
          .class("flex items-center gap-2 min-h-5 px-2 cursor-pointer text-sm text-tx-2 hover:text-tx")
          .children(
            active && h.span.attr("aria-hidden", "true").class(runningDotClass),
            active && !open
              ? CurrentStep(h, items, cwd)
              : ActivityTotals(h, items, active ? null : activityDuration(items, startedAt)),
            h.span.attr("aria-hidden", "true").class(chevronClass).children(ChevronIcon(h)),
          ),
        open &&
          h.div
            .class("flex flex-col gap-2 mt-2 ml-2 pl-1 border-l border-ui")
            .children(
              items
                .filter((item) => !isWithheldThought(item))
                .map((item) => TimelineItemView(h, { key: item.id, props: { item, provider, cwd } })),
              CollapseButton(h),
            ),
      );
  },
});

/** `span`s: what the agent does right now, and to what. */
const CurrentStep = <M>(h: Html.H<M>, items: ReadonlyArray<ActivityItem>, cwd: string) => {
  const { label, subject } = currentStep(items, cwd);
  return [
    h.span.key("label").class("shrink-0").children(label),
    subject !== null && h.span.key("subject").attr("title", subject).class("min-w-0 truncate").children(subject),
  ];
};

/** `span`s: how much was done, how long it took, and how many calls failed. */
const ActivityTotals = <M>(h: Html.H<M>, items: ReadonlyArray<ActivityItem>, duration: string | null) => {
  const { text, failed } = summarizeActivity(items);
  return [
    h.span.key("totals").class("min-w-0").children(text),
    duration !== null && h.span.key("duration").class("shrink-0 text-xs tabular-nums").children(duration),
    failed > 0 && h.span.key("failed").class("shrink-0 text-xs text-re-tx").children(`失敗 ${failed} 件`),
  ];
};

/** Closes the group from its end, without the way back up to its line. */
const CollapseButton = (h: Html.H<ActivityGroupMessage>) =>
  Button(h, { onPress: ActivityGroupMessage.ClickedCollapse() })
    .class(
      "self-start inline-flex items-center gap-2 min-h-5 px-2 rounded-md text-sm text-tx-2 cursor-pointer hover:text-tx focus-visible:outline-2 focus-visible:outline-bl",
    )
    .children(CollapseIcon(h), "折りたたむ");
