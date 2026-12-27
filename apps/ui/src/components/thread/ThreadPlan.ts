import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Collapsible } from "effect/ui/kit";
import { type TodoStatus, todoStatusLabel } from "../../parsers/ToolCallParser";
import { LiveThread } from "../../state/LiveThread";
import { defineIcon } from "../icon/Icon";
import { CloseIcon } from "../icon/glyphs";
import { activePlan, type PlanStep } from "./lib/plan";
import { ShowStep } from "./lib/ShowStep";
import { arrivingCardClass, threadColumnClass } from "./lib/styles";
import checkSvg from "../icon/svg/check.svg" with { type: "text" };
import chevronDownSvg from "../icon/svg/chevron-down.svg" with { type: "text" };

const DoneIcon = defineIcon(checkSvg, { size: 14 });
const ChevronIcon = defineIcon(chevronDownSvg, { size: 14 });

const ThreadPlanMessage = UiSchema.TaggedEnum({
  ToggledSteps: { open: Schema.Boolean },
});
type ThreadPlanMessage = typeof ThreadPlanMessage.Type;

export const ThreadPlanEvents = UiSchema.TaggedEnum({
  Toggled: { open: Schema.Boolean },
});

type H = Html.H<ThreadPlanMessage>;

/**
 * The card stands on the composer and goes on behind it, narrower than that one. It reaches down far enough to be
 * behind the composer's round corners, also when the tab over the composer's edge (`FollowUpTab.swift`) pushes them down.
 */
const cardClass = "mx-5.5 -mb-10 pb-10 rounded-t-2xl border border-b-0 border-ui bg-bg-2";

const headerClass =
  "group/plan flex items-center gap-2 w-full h-11 px-4 rounded-t-2xl text-xs text-tx-2 cursor-pointer hover:text-tx focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-bl";

const stepsPanelClass =
  "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-250 ease-smooth-out motion-reduce:transition-none data-starting-style:h-0 data-ending-style:h-0";

/**
 * The plan that the agent works through while its turn runs, above the composer: how far it is, and its steps unless
 * they are folded.
 *
 * ```
 * div column
 * └─ section plan (Collapsible root, while there is a plan)
 *    ├─ PlanHeader (Collapsible trigger)
 *    └─ div (Collapsible panel)
 *       └─ ul  ShowStep
 *          └─ PlanStepRow (one per step)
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
  model: Schema.Null,
  message: ThreadPlanMessage,
  events: ThreadPlanEvents,
  queries: {
    items: {
      query: LiveThread,
      args: ({ props }) => (props.activeTurnId === null ? undefined : { threadId: props.threadId }),
    },
  },
}).make({
  init: () => null,
  update: {
    ToggledSteps: ($, { open }) => $.emit(ThreadPlanEvents.Toggled({ open })),
  },
  view: (h) => {
    const { items } = h.queries;
    const plan = AsyncResult.isSuccess(items) ? activePlan(items.value, h.props.activeTurnId) : null;
    return h.div.class("shrink-0", threadColumnClass).children(
      plan !== null &&
        Collapsible(h, {
          props: { open: h.props.open },
          onEmit: {
            Toggled: ({ open }) => ThreadPlanMessage.ToggledSteps({ open }),
            Settled: () => undefined,
          },
          view: (fold) =>
            fold.root(h.section.attr("aria-label", "プラン").class(cardClass, arrivingCardClass)).children(
              fold.trigger(h.button.class(headerClass)).children(...PlanHeader(h, plan)),
              fold.panel(h.div.class(stepsPanelClass))?.children(
                h.ul
                  .class("max-h-[30vh] overflow-y-auto px-4 pb-3")
                  .onMount(ShowStep({ index: runningStep(plan) }))
                  .children(plan.map((step, index) => PlanStepRow(h, step, index))),
              ),
            ),
        }),
    );
  },
});

/** `span`s: that the plan is under way, how many of its steps are done, and the chevron. */
const PlanHeader = (h: H, plan: ReadonlyArray<PlanStep>) => [
  h.span
    .key("title")
    .class("rounded-full px-2 py-0.5 font-medium whitespace-nowrap bg-bl-bg-2 text-bl-tx")
    .children("プランを実行中"),
  h.span
    .key("progress")
    .class("ml-auto tabular-nums")
    .children(`${plan.filter(({ status }) => status === "done").length}/${plan.length}`),
  h.span
    .key("chevron")
    .attr("aria-hidden", "true")
    .class(
      "inline-flex transition-[rotate] duration-250 ease-smooth-out motion-reduce:transition-none group-not-data-panel-open/plan:rotate-180",
    )
    .children(ChevronIcon(h)),
];

/** The step that the agent is on; null while it is on none. */
const runningStep = (plan: ReadonlyArray<PlanStep>): number | null => {
  const index = plan.findIndex(({ status }) => status === "running");
  return index === -1 ? null : index;
};

/** `li`: the mark of how far the step is, and what it is. */
const PlanStepRow = (h: H, { label, status }: PlanStep, index: number) =>
  h.li
    .key(`step-${index}`)
    .attrs({ "aria-current": status === "running" ? "step" : undefined })
    .class("flex items-center gap-2.5 h-8 text-sm", status === "running" ? "font-medium text-tx" : "text-tx-2")
    .children(
      h.span
        .class("shrink-0 inline-flex items-center justify-center size-3.5")
        .children(StepMark(h, status), h.span.class("sr-only").children(todoStatusLabel(status))),
      h.span.attr("title", label).class("min-w-0 truncate").children(label),
    );

/** A check once the step is done, a dot while the agent is on it, and a ring before. */
const StepMark = (h: H, status: TodoStatus) => {
  switch (status) {
    case "done":
      return DoneIcon(h).class("text-gr");
    case "running":
      return h.span.class("size-2.5 rounded-full bg-bl");
    case "pending":
      return h.span.class("size-2.5 rounded-full border-[1.5px] border-tx-3");
    case "failed":
      return CloseIcon(h).class("text-re");
    case "skipped":
      return h.span.class("w-2.5 h-0.5 bg-tx-3");
  }
};
