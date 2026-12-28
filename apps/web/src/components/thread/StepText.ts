import { Schema } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { afterReveal, SlitText } from "../kit/SlitText";

export const StepTextMessage = UiSchema.TaggedEnum({
  ChangedStep: { previous: Schema.String },
  FinishedReveal: {},
});

/**
 * `span`: what an agent does right now. Slits go through it as long as it is there, and one leaves the next step behind
 * it. Steps that come while that one is on its way only take the place of the text, or it would start over each time.
 */
export const StepText = Html.component({
  name: "StepText",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Struct({
    /** The step before, while the slit takes it away. */
    leaving: Schema.NullOr(Schema.String),
  }),
  message: StepTextMessage,
}).make({
  init: () => ({ leaving: null }),
  onPropsChange: (props, previous) =>
    props.text !== previous.text ? StepTextMessage.ChangedStep({ previous: previous.text }) : undefined,
  subscriptions: ({ model }) => [
    model.leaving !== null && Subscription.make("reveal", afterReveal(StepTextMessage.FinishedReveal())),
  ],
  update: {
    ChangedStep: ($, { previous }) => $.evolve({ leaving: $.model.leaving ?? previous }),
    FinishedReveal: ($) => $.evolve({ leaving: null }),
  },
  view: (h, { leaving }) => SlitText(h, { text: h.props.text, leaving, moving: true }),
});
