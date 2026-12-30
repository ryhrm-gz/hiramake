import { DateTime, Effect, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { durationLabel } from "../kit/lib/durationLabel";
import { secondsBetween } from "./lib/activity";

const ElapsedMessage = UiSchema.TaggedEnum({
  Ticked: { now: Schema.String },
});

/** `span`: how long it has been since `since`, by the second. It has its own clock, so only it is drawn again. */
export const Elapsed = Html.component({
  name: "Elapsed",
  props: Schema.Struct({ since: Schema.String }),
  model: Schema.Struct({ now: Schema.NullOr(Schema.String) }),
  message: ElapsedMessage,
}).make({
  init: () => ({ now: null }),
  subscriptions: () => [
    Subscription.make(
      "clock",
      Stream.tick("1 second").pipe(
        Stream.mapEffect(() =>
          Effect.map(DateTime.now, (now) => ElapsedMessage.Ticked({ now: DateTime.formatIso(now) })),
        ),
      ),
    ),
  ],
  update: {
    Ticked: ($, { now }) => $.evolve({ now }),
  },
  view: (h, { now }) => h.span(now === null ? "" : durationLabel(Math.max(0, secondsBetween(h.props.since, now)))),
});
