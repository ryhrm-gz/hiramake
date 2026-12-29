import { Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Collapsible } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { AppLocale, t } from "../../services/AppLanguage";
import { LiveThread } from "../../state/LiveThread";
import type { TimelineItem } from "../../state/Timeline";
import { defineIcon } from "../icon/Icon";
import { MarkShown } from "../kit/lib/MarkShown";
import { insetFocusRingClass } from "../kit/lib/styles";
import { CARD } from "./lib/MoveCards";
import { activePlan, isUnfinished, type PlanStep } from "./lib/plan";
import { ShowStep } from "./lib/ShowStep";
import { onComposerCardClass, threadColumnClass } from "./lib/styles";
import { StepMark } from "./StepMark";
import chevronDownSvg from "../icon/svg/chevron-down.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14 });

export const ThreadPlanMessage = UiSchema.TaggedEnum({
  ToggledSteps: { open: Schema.Boolean },
  /** The thread's items are there, with or without a plan in them. */
  LoadedThread: {},
  /** A plan is there with something left to do. */
  ShowedPlan: {},
  /** All of it has been done for a moment. */
  LeftPlan: {},
});
export type ThreadPlanMessage = typeof ThreadPlanMessage.Type;

export const ThreadPlanEvents = UiSchema.TaggedEnum({
  Toggled: { open: Schema.Boolean },
});

type H = Html.H<ThreadPlanMessage>;

const headerClass = `group/plan flex items-center gap-2 w-full h-11 px-4 rounded-t-2xl text-xs text-tx-2 cursor-pointer hover:text-tx ${insetFocusRingClass}`;

/** How long the plan stays once its last step is done, so that this is seen. */
const DONE_FOR = "900 millis";

const stepsPanelClass =
  "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-250 ease-smooth-out motion-reduce:transition-none data-starting-style:h-0 data-ending-style:h-0";

/**
 * The plan that the agent works through while its turn runs, above the composer: how far it is, and its steps unless
 * they are folded. It is there until all of them are done, and a moment longer.
 *
 * ```
 * div
 * └─ div column (while there is a plan)
 *    └─ section plan (Collapsible root)
 *       ├─ PlanHeader (Collapsible trigger)
 *       └─ div (Collapsible panel)
 *          └─ div steps  MarkShown
 *             └─ ul  ShowStep
 *                └─ PlanStepRow (one per step)
 * ```
 */
export const ThreadPlan = Html.component({
  name: "ThreadPlan",
  props: Schema.Struct({
    threadId: Schema.String,
    /** The turn that runs in the thread, if one does. */
    activeTurnId: Schema.NullOr(Schema.String),
    /** Whether the steps are shown. The panel keeps it, as the card comes and goes with each plan. */
    open: Schema.Boolean,
  }),
  model: Schema.Struct({
    /** Whether the thread's items were there before: a plan that comes with them is just there, without moving in. */
    loaded: Schema.Boolean,
    /** Whether the plan was here before it was done: one that was done by then does not come any more. */
    shown: Schema.Boolean,
  }),
  message: ThreadPlanMessage,
  events: ThreadPlanEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    items: {
      query: LiveThread,
      args: ({ props }) => (props.activeTurnId === null ? undefined : { threadId: props.threadId }),
    },
  },
}).make({
  init: () => ({ loaded: false, shown: false }),
  subscriptions: ({ props, queries, model: { loaded, shown } }) => {
    const plan = planIn(queries.items, props.activeTurnId);
    return [
      AsyncResult.isSuccess(queries.items) &&
        !loaded &&
        Subscription.make("loaded", Stream.succeed(ThreadPlanMessage.LoadedThread())),
      plan !== null &&
        isUnfinished(plan) &&
        !shown &&
        Subscription.make("showed", Stream.succeed(ThreadPlanMessage.ShowedPlan())),
      plan !== null &&
        !isUnfinished(plan) &&
        shown &&
        Subscription.make("left", Stream.fromEffect(Effect.as(Effect.sleep(DONE_FOR), ThreadPlanMessage.LeftPlan()))),
    ];
  },
  update: {
    ToggledSteps: ($, { open }) => $.emit(ThreadPlanEvents.Toggled({ open })),
    LoadedThread: ($) => $.evolve({ loaded: true }),
    ShowedPlan: ($) => $.evolve({ shown: true }),
    LeftPlan: ($) => $.evolve({ shown: false }),
  },
  view: (h, { loaded, shown }) => {
    const lang = h.reads.lang;
    const plan = planIn(h.queries.items, h.props.activeTurnId);
    return h.div.class("shrink-0").children(
      plan !== null &&
        (shown || isUnfinished(plan)) &&
        h.div
          .key("plan")
          .attrs({ "data-testid": "plan-card", [CARD]: loaded ? "" : undefined })
          .class("flow-root", threadColumnClass)
          .children(
            Collapsible(h, {
              props: { open: h.props.open },
              onEmit: {
                Toggled: ({ open }) => ThreadPlanMessage.ToggledSteps({ open }),
                Settled: () => undefined,
              },
              view: (fold) =>
                fold
                  .root(h.section.attr("aria-label", t(lang)("thread.planLabel")).class(onComposerCardClass))
                  .children(
                    fold.trigger(h.button.class(headerClass)).children(...PlanHeader(h, plan, lang)),
                    fold.panel(h.div.class(stepsPanelClass))?.children(PlanSteps(h, plan, lang)),
                  ),
            }),
          ),
    );
  },
});

const planIn = (
  items: AsyncResult.AsyncResult<ReadonlyArray<TimelineItem>, unknown>,
  activeTurnId: string | null,
): ReadonlyArray<PlanStep> | null => (AsyncResult.isSuccess(items) ? activePlan(items.value, activeTurnId) : null);

/** `span`s: that the plan is under way, how many of its steps are done, and the chevron. */
const PlanHeader = (h: H, plan: ReadonlyArray<PlanStep>, language?: Language) => [
  h.span
    .key("title")
    .class("rounded-full px-2 py-0.5 font-medium whitespace-nowrap bg-cy-bg-2 text-cy-tx")
    .children(t(language)("thread.planRunning")),
  PlanProgress(h, plan).key("progress"),
  h.span
    .key("chevron")
    .attr("aria-hidden", "true")
    .class(
      "inline-flex transition-[rotate] duration-250 ease-smooth-out motion-reduce:transition-none group-not-data-panel-open/plan:rotate-180",
    )
    .children(ChevronIcon(h)),
];

/** `span`: how many of the steps are done, a number that comes in from below as it changes. */
const PlanProgress = (h: H, plan: ReadonlyArray<PlanStep>) => {
  const done = plan.filter(({ status }) => status === "done").length;
  return h.span
    .attr("data-testid", "plan-progress")
    .class("group/progress ml-auto inline-flex tabular-nums")
    .onMount(MarkShown())
    .children(
      h.span
        .key(`done-${done}`)
        .class(
          "transition-[opacity,translate] duration-250 ease-smooth-out motion-reduce:transition-none group-data-shown/progress:starting:translate-y-1.5 group-data-shown/progress:starting:opacity-0",
        )
        .children(`${done}`),
      `/${plan.length}`,
    );
};

/** `div`: the plan's steps, whose marks change in sight but are just there once they are unfolded. */
const PlanSteps = (h: H, plan: ReadonlyArray<PlanStep>, language?: Language) =>
  h.div
    .attr("data-testid", "plan-steps")
    .class("group/steps")
    .onMount(MarkShown())
    .children(
      h.ul
        .class("max-h-[30vh] overflow-y-auto px-4 pb-3")
        .onMount(ShowStep({ index: runningStep(plan) }))
        .children(plan.map((step, index) => PlanStepRow(h, step, index, language))),
    );

/** The step that the agent is on; null while it is on none. */
const runningStep = (plan: ReadonlyArray<PlanStep>): number | null => {
  const index = plan.findIndex(({ status }) => status === "running");
  return index === -1 ? null : index;
};

/** `li`: the mark of how far the step is, and what it is. */
const PlanStepRow = (h: H, { label, status }: PlanStep, index: number, language?: Language) =>
  h.li
    .key(`step-${index}`)
    // Claude adds its tasks one after another.
    .attr(CARD, "")
    .attrs({ "aria-current": status === "running" ? "step" : undefined })
    .class(
      "flex items-center gap-2.5 h-8 text-sm transition-colors duration-250 ease-smooth-out motion-reduce:transition-none",
      status === "running" ? "font-medium text-tx" : "text-tx-2",
    )
    .children(
      StepMark(h, status, language),
      h.span.attr("title", label).class("min-w-0 truncate").children(label),
    );
