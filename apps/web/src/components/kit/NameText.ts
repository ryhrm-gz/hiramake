import { Effect, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

/** How long the last slit takes, as `name-reveal` does in `global.css`. */
const REVEAL = "750 millis";
/** How long after the naming a name may still come: a branch's is only shown once git was read again. */
const NAME_DELAY = "2 seconds";

export const NameTextMessage = UiSchema.TaggedEnum({
  StartedNaming: {},
  ChangedText: { previous: Schema.String },
  FinishedReveal: {},
  StoppedExpecting: {},
});

const after = (delay: typeof REVEAL | typeof NAME_DELAY, message: typeof NameTextMessage.Type) =>
  Stream.fromEffect(Effect.as(Effect.sleep(delay), message));

/**
 * `span`: a title or a branch, cut off where there is no room. While a model makes a name for what it stands for
 * (`naming`), a slit as in our icons goes through the text there is until then, and the last one leaves the name behind
 * it. The app has the same (`NameText.swift`).
 */
export const NameText = Html.component({
  name: "NameText",
  props: Schema.Struct({ text: Schema.String, naming: Schema.Boolean }),
  model: Schema.Struct({
    /** Whether another text would be the name that was being made. */
    expecting: Schema.Boolean,
    /** What the name takes the place of, while it does. */
    leaving: Schema.NullOr(Schema.String),
  }),
  message: NameTextMessage,
}).make({
  init: ($) => ({ expecting: $.props.naming, leaving: null }),
  onPropsChange: (props, previous) =>
    props.text !== previous.text
      ? NameTextMessage.ChangedText({ previous: previous.text })
      : props.naming && !previous.naming
        ? NameTextMessage.StartedNaming()
        : undefined,
  subscriptions: ({ model, props }) => [
    model.leaving !== null &&
      Subscription.make(`reveal ${props.text}`, after(REVEAL, NameTextMessage.FinishedReveal())),
    model.expecting &&
      !props.naming &&
      Subscription.make("expect", after(NAME_DELAY, NameTextMessage.StoppedExpecting())),
  ],
  update: {
    StartedNaming: ($) => $.evolve({ expecting: true }),
    ChangedText: ($, { previous }) =>
      $.evolve({ expecting: $.props.naming, leaving: $.model.expecting ? previous : null }),
    FinishedReveal: ($) => $.evolve({ leaving: null }),
    StoppedExpecting: ($) => $.evolve({ expecting: false }),
  },
  view: (h, { leaving }) =>
    h.span.class("min-w-0 grid grid-cols-[minmax(0,max-content)]").children(
      h.span
        .class(textClass, leaving !== null ? "name-arriving" : h.props.naming && "name-in-making")
        .children(h.props.text),
      leaving !== null && h.span.attr("aria-hidden", "true").class(textClass, "name-leaving").children(leaving),
    ),
});

/** Both texts are in one place, so that the slit is too. */
const textClass = "col-start-1 row-start-1 truncate";
