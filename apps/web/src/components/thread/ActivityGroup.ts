import { Schema } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { ProviderKind } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { ThinkingItem, ToolCallItem } from "../../state/Timeline";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { type ActivityItem, activityDuration, isWithheldThought, stepLine, summarizeActivity } from "./lib/activity";
import { focusRingClass } from "../kit/lib/styles";
import { afterReveal, LeavingText, slitPlaceClass } from "../kit/SlitText";
import { FOLD, foldChevronMotionClass, foldLineClass, foldPanelClass } from "./lib/styles";
import { StepText } from "./StepText";
import { TimelineItemView } from "./TimelineItem";
import chevronRightSvg from "../icon/svg/chevron-right.svg" with { type: "text" };
import chevronUpSvg from "../icon/svg/chevron-up.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12 });
const CollapseIcon = defineIcon(chevronUpSvg, { size: 14 });

/** Shown on hover, and turned down while the group is open. */
const chevronClass = `${foldChevronMotionClass} group-hover/activity:opacity-100 group-data-open/activity:opacity-100 group-data-open/activity:rotate-90`;

/** The line that opens the group, focused again when the button at the group's end closes it. */
const ActivityLine = Html.ref("ActivityLine", "button");

export const ActivityGroupMessage = UiSchema.TaggedEnum({
  ToggledActivity: { open: Schema.Boolean },
  ClickedCollapse: {},
  /** `step`: the one the agent was on last. */
  FinishedActivity: { step: Schema.String },
  FinishedReveal: {},
});
export type ActivityGroupMessage = typeof ActivityGroupMessage.Type;

// The end of a long group can be far below its line, so closing it there would leave the user somewhere else.
const returnToLine = Command.asNoop(HtmlCommand.Focus.make({ ref: ActivityLine }));

/**
 * What the agent did between two messages, folded into a line: the step it is on while `active`, and what it did in
 * all once it is over. The steps are drawn only while it is open.
 *
 * ```
 * div activity (Collapsible root)
 * ├─ button (trigger)  CurrentStep | ActivityTotals, then the chevron
 * └─ div steps (panel, while open)
 *    ├─ TimelineItemView (one per item with something to show)
 *    └─ CollapseButton
 * ```
 */
export const ActivityGroup = Html.component({
  name: "ActivityGroup",
  props: Schema.Struct({
    items: Schema.Array(Schema.Union([ThinkingItem, ToolCallItem])),
    startedAt: Schema.NullOr(Schema.String),
    active: Schema.Boolean,
    provider: ProviderKind,
    cwd: Schema.String,
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    /** The last step, while a slit takes it away and leaves what was done in all. */
    leaving: Schema.NullOr(Schema.String),
  }),
  message: ActivityGroupMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: false, leaving: null }),
  onPropsChange: (props, previous) =>
    previous.active && !props.active
      ? ActivityGroupMessage.FinishedActivity({ step: stepLine(previous.items, previous.cwd) })
      : undefined,
  subscriptions: ({ model }) => [
    model.leaving !== null && Subscription.make("reveal", afterReveal(ActivityGroupMessage.FinishedReveal())),
  ],
  update: {
    ToggledActivity: ($, { open }) => $.evolve({ open, leaving: null }),
    ClickedCollapse: ($) => $.evolve({ open: false }).run(returnToLine),
    // An open group's line has said what was done in all along.
    FinishedActivity: ($, { step }) => $.evolve({ leaving: $.model.open ? null : step }),
    FinishedReveal: ($) => $.evolve({ leaving: null }),
  },
  view: (h, { open, leaving }) => {
    const lang = h.reads.lang;
    const { items, startedAt, active, provider, cwd } = h.props;
    return Collapsible(h, {
      props: { open },
      onEmit: {
        Toggled: ({ open }) => ActivityGroupMessage.ToggledActivity({ open }),
        Settled: () => undefined,
      },
      view: (fold) =>
        fold
          .root(h.div.attrs({ "data-testid": "activity", [FOLD]: "" }).class("group/activity"))
          .children(
            fold
              .trigger(h.button.ref(ActivityLine).class("px-2", foldLineClass))
              .children(
                active && LoadingIcon(h, { size: 14 }).class("text-cy"),
                active && !open
                  ? CurrentStep(h, items, cwd, lang)
                  : ActivityTotals(h, items, {
                      duration: active ? null : activityDuration(items, startedAt),
                      leaving: active ? null : leaving,
                      language: lang,
                    }),
                h.span.attr("aria-hidden", "true").class(chevronClass).children(ChevronIcon(h)),
              ),
            fold.panel(h.div.class(foldPanelClass))?.children(
              h.div.class("flex flex-col gap-2 mt-2 ml-2 pl-1 border-l border-ui").children(
                items
                  .filter((item) => !isWithheldThought(item))
                  .map((item) =>
                    TimelineItemView(h, { key: item.id, props: { item, provider, cwd, mentionable: [] } }),
                  ),
                CollapseButton(h, lang),
              ),
            ),
          ),
    });
  },
});

/** `span`: what the agent does right now, and to what. */
const CurrentStep = <M>(h: Html.H<M>, items: ReadonlyArray<ActivityItem>, cwd: string, language?: Language) => {
  const text = stepLine(items, cwd, language);
  return h.span
    .key("step")
    .attr("title", text)
    .class("min-w-0")
    .children(StepText(h, { key: "step", props: { text } }));
};

/**
 * How much was done, how long it took, and how many calls failed, all of which a slit leaves behind it in the place of
 * the last step (`leaving`).
 *
 * ```
 * span totals
 * ├─ span
 * │  ├─ span  (how much)
 * │  ├─ span  (how long)
 * │  └─ span  (how many failed)
 * └─ LeavingText
 * ```
 */
const ActivityTotals = <M>(
  h: Html.H<M>,
  items: ReadonlyArray<ActivityItem>,
  {
    duration,
    leaving,
    language,
  }: { readonly duration: string | null; readonly leaving: string | null; readonly language?: Language | undefined },
) => {
  const tr = t(language);
  const { text, failed } = summarizeActivity(items, language);
  return h.span
    .key("totals")
    .class("min-w-0 grid grid-cols-[minmax(0,max-content)]")
    .children(
      h.span
        .class("min-w-0 flex items-center gap-2", slitPlaceClass, leaving !== null && "slit-arriving")
        .children(
          h.span.class("min-w-0").children(text),
          duration !== null && h.span.class("shrink-0 text-xs tabular-nums").children(duration),
          failed > 0 && h.span.class("shrink-0 text-xs text-re-tx").children(tr("activity.failedCount", { count: failed })),
        ),
      leaving !== null && LeavingText(h, leaving),
    );
};

/** Closes the group from its end, without the way back up to its line. */
const CollapseButton = (h: Html.H<ActivityGroupMessage>, language?: Language) =>
  Button(h, { onPress: ActivityGroupMessage.ClickedCollapse() })
    .class(
      "self-start inline-flex items-center gap-2 min-h-5 px-2 rounded-lg text-sm text-tx-2 cursor-pointer hover:text-tx",
      focusRingClass,
    )
    .children(CollapseIcon(h), t(language)("activity.collapse"));
