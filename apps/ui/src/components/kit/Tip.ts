import { Schema } from "effect";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Positioning, Tooltip } from "effect/ui/kit";

const TipMessage = UiSchema.TaggedEnum({
  RequestedOpenTip: {},
  RequestedCloseTip: {},
});

/**
 * A kit `Tooltip` that keeps its own open state, so a view can label a button without a
 * Model field and two messages per tooltip. Draw it with {@link withTip}.
 */
export const Tip = Html.component({
  name: "Tip",
  props: Schema.Struct({
    side: Schema.optional(Positioning.Side),
    /** The tip adds to the trigger's own name, such as a shortcut, so screen readers hear it too. */
    describesTrigger: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TipMessage,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenTip: ($) => $.evolve({ open: true }),
    RequestedCloseTip: ($) => $.evolve({ open: false }),
  },
  parts: (p, model) =>
    p.child(Tooltip, {
      props: {
        open: model.open,
        side: p.props.side ?? "bottom",
        sideOffset: 6,
        delay: 500,
        disableHoverablePopup: true,
        ...(p.props.describesTrigger !== undefined ? { describesTrigger: p.props.describesTrigger } : {}),
      },
      onEmit: {
        RequestedOpen: () => TipMessage.RequestedOpenTip(),
        RequestedClose: () => TipMessage.RequestedCloseTip(),
      },
      parts: (tooltip) => ({
        open: model.open,
        trigger: tooltip.trigger,
        positioner: p.part(tooltip.positioner, (b) => b.class("z-50")),
        popup: p.part(tooltip.popup, (b) =>
          b.class(
            "max-w-80 py-1 px-2 border border-ui-2 rounded-lg bg-bg-2 text-tx text-xs leading-[1.4] wrap-anywhere pointer-events-none origin-(--transform-origin) transition-[opacity,scale] duration-150 ease-[ease-out] data-instant:transition-none motion-reduce:transition-none starting:data-open:opacity-0 starting:data-open:scale-98",
          ),
        ),
      }),
    }),
});

/**
 * Puts a tooltip on a button: `withTip(h, { key, label, trigger: Button(h, { onPress }).children("+") })`.
 * The tooltip is a visual label only, so the trigger keeps its own accessible name (`aria-label`
 * or text) unless `describesTrigger` makes the tip its description.
 */
export const withTip = <M, B extends View.PartTarget<"button">>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly trigger: B;
    readonly side?: Positioning.Side | undefined;
    readonly describesTrigger?: boolean | undefined;
  },
) =>
  Tip(h, {
    key: options.key,
    props: {
      ...(options.side !== undefined ? { side: options.side } : {}),
      ...(options.describesTrigger !== undefined ? { describesTrigger: options.describesTrigger } : {}),
    },
    view: (tip) =>
      h.span.class("contents").children(
        tip.trigger(options.trigger),
        // The label is drawn only while the tip shows, so a closed tip adds no text to the page.
        tip.positioner(h.div).children(tip.open && tip.popup(h.div).children(options.label)),
      ),
  });
