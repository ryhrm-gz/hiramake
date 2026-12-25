import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Select } from "effect/ui/kit";
import checkSvg from "../icon/svg/check.svg" with { type: "text" };
import chevronDownSvg from "../icon/svg/chevron-down.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { popupMotionClass, selectTriggerClass } from "./lib/styles";

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14 });
const CheckIcon = defineIcon(checkSvg, { size: 14 });

const SelectMenuOption = Schema.Struct({ value: Schema.String, label: Schema.String });
type SelectMenuOption = typeof SelectMenuOption.Type;

const SelectMenuMessage = UiSchema.TaggedEnum({
  RequestedOpenSelect: {},
  RequestedCloseSelect: {},
  PickedOption: { value: Schema.String },
});

export const SelectMenuEvents = UiSchema.TaggedEnum({
  Picked: { value: Schema.String },
});

/**
 * A kit `Select` that keeps its own open state and draws the app's trigger, popup and options.
 * The value stays the caller's: it passes `value` and stores what `Picked` reports. Draw it with {@link selectMenu}.
 */
export const SelectMenu = Html.component({
  name: "SelectMenu",
  props: Schema.Struct({
    value: Schema.String,
    options: Schema.Array(SelectMenuOption),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SelectMenuMessage,
  events: SelectMenuEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenSelect: ($) => $.evolve({ open: true }),
    RequestedCloseSelect: ($) => $.evolve({ open: false }),
    PickedOption: ($, { value }) => (value === $.props.value ? $.model : $.emit(SelectMenuEvents.Picked({ value }))),
  },
  parts: (p, model) =>
    p.child(Select, {
      props: {
        open: model.open,
        value: p.props.value,
        items: p.props.options,
        alignItemWithTrigger: false,
        side: "bottom",
        align: "start",
        sideOffset: 4,
      },
      onEmit: {
        RequestedOpen: () => SelectMenuMessage.RequestedOpenSelect(),
        RequestedClose: () => SelectMenuMessage.RequestedCloseSelect(),
        Picked: ({ value }) => SelectMenuMessage.PickedOption({ value: String(value) }),
        Settled: () => undefined,
      },
      parts: (select) => ({
        label: select.label,
        trigger: select.trigger,
        value: p.part(select.value, (b) => b.class("flex-1 min-w-0 truncate group-data-placeholder:opacity-70")),
        icon: p.part(select.icon, (b) => b.class("shrink-0 inline-flex text-tx-3")),
        positioner: p.part(select.positioner, (b) => b.class("z-50")),
        popup: p.part(select.popup, (b) =>
          b.class(
            "min-w-(--anchor-width) max-h-[min(320px,var(--available-height))] overflow-y-auto p-1 border border-ui-2 rounded-xl bg-bg-2 shadow-popup text-sm",
            popupMotionClass,
          ),
        ),
        item: select.item,
        itemText: p.part(select.itemText, (b) => b.class("flex-1 min-w-0")),
        itemIndicator: select.itemIndicator,
      }),
    }),
});

/**
 * A labelled select: `selectMenu(h, { key, label, value, options, onPick })`. `fieldClass` and `labelClass` style the
 * wrapper and the label the way the caller's form does. The trigger is as wide as its value.
 */
export const selectMenu = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    readonly options: ReadonlyArray<SelectMenuOption>;
    readonly fieldClass?: string | undefined;
    readonly labelClass?: string | undefined;
    readonly onPick: (value: string) => M;
  },
) =>
  SelectMenu(h, {
    key: options.key,
    props: { value: options.value, options: options.options },
    onEmit: { Picked: ({ value }) => options.onPick(value) },
    view: (select) =>
      h.div.class(options.fieldClass).children(
        select.label(h.div.class(options.labelClass)).children(options.label),
        select
          .trigger(h.button.class(selectTriggerClass))
          .children(select.value(h.span), select.icon(h.span).attr("aria-hidden", "true").children(ChevronIcon(h))),
        select.positioner(h.div).children(
          select.popup(h.div).children(
            options.options.map((option) =>
              select
                .item({
                  element: h.div
                    .class(
                      "flex items-center gap-2 py-1.5 px-2 rounded-lg cursor-pointer outline-none data-highlighted:bg-ui data-disabled:opacity-50 data-disabled:cursor-not-allowed text-tx",
                    )
                    .attr("data-value", option.value),
                  value: option.value,
                })
                .children(
                  select.itemText(h.div).children(option.label),
                  select
                    .itemIndicator({ element: h.span.class("shrink-0 inline-flex"), value: option.value })
                    ?.children(CheckIcon(h)),
                ),
            ),
          ),
        ),
      ),
  });
