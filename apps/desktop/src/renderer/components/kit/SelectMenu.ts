import { Schema } from "effect";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Select } from "effect/ui/kit";
import checkSvg from "@tabler/icons/outline/check.svg" with { type: "text" };
import chevronDownSvg from "@tabler/icons/outline/chevron-down.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { popupMotionClass, selectTriggerClass, type SelectTriggerVariant } from "./lib/styles";

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14, strokeWidth: 2 });
const CheckIcon = defineIcon(checkSvg, { size: 14, strokeWidth: 2 });

export const SelectMenuOption = Schema.Struct({ value: Schema.String, label: Schema.String });
export type SelectMenuOption = typeof SelectMenuOption.Type;

// The kit treats "" as no value, so an option for "use the default" travels under its own value.
const EMPTY = "__empty__";
const toKit = (value: string) => (value === "" ? EMPTY : value);
const fromKit = (value: string) => (value === EMPTY ? "" : value);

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
 * The value stays the caller's: it passes `value` and stores what `Picked` reports. An option
 * whose value is `""` works, unlike in the kit. Draw it with {@link selectMenu}.
 */
export const SelectMenu = Html.component({
  name: "SelectMenu",
  props: Schema.Struct({
    value: Schema.String,
    options: Schema.Array(SelectMenuOption),
    disabled: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SelectMenuMessage,
  events: SelectMenuEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenSelect: ($) => $.evolve({ open: true }),
    RequestedCloseSelect: ($) => $.evolve({ open: false }),
    PickedOption: ($, { value }) =>
      fromKit(value) === $.props.value ? $.model : $.emit(SelectMenuEvents.Picked({ value: fromKit(value) })),
  },
  parts: (p, model) => {
    const items = p.props.options.map((option) => ({ value: toKit(option.value), label: option.label }));
    return p.child(Select, {
      props: {
        open: model.open,
        value: toKit(p.props.value),
        items,
        disabled: p.props.disabled === true,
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
        /** The caller's options, each with the value the kit knows it by. */
        options: p.props.options.map((option) => ({ ...option, kitValue: toKit(option.value) })),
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
    });
  },
});

/**
 * A labelled select: `selectMenu(h, { key, label, value, options, onPick })`. `fieldClass`
 * and `labelClass` style the wrapper and the label the way the caller's form does. The trigger fills
 * the field, or fits its value with `variant: "inline"`, or without a border with `variant: "quiet"`. `optionIcon` draws an icon before each option's label, and before the
 * picked one in the trigger.
 */
export const selectMenu = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    readonly options: ReadonlyArray<SelectMenuOption>;
    readonly disabled?: boolean | undefined;
    readonly fieldClass?: string | undefined;
    readonly labelClass?: string | undefined;
    readonly variant?: SelectTriggerVariant | undefined;
    readonly optionIcon?: ((value: string) => View.Input<M>) | undefined;
    readonly onPick: (value: string) => M;
  },
) =>
  SelectMenu(h, {
    key: options.key,
    props: {
      value: options.value,
      options: options.options,
      ...(options.disabled !== undefined ? { disabled: options.disabled } : {}),
    },
    onEmit: { Picked: ({ value }) => options.onPick(value) },
    view: (select) =>
      h.div.class(options.fieldClass).children(
        select.label(h.div.class(options.labelClass)).children(options.label),
        select
          .trigger(h.button.class(selectTriggerClass(options.variant)))
          .children(
            options.optionIcon?.(options.value),
            select.value(h.span),
            select.icon(h.span).attr("aria-hidden", "true").children(ChevronIcon(h)),
          ),
        select.positioner(h.div).children(
          select.popup(h.div).children(
            select.options.map((option) =>
              select
                .item({
                  element: h.div
                    .class(
                      "flex items-center gap-2 py-1.5 px-2 rounded-lg cursor-pointer outline-none data-highlighted:bg-ui data-disabled:opacity-50 data-disabled:cursor-not-allowed text-tx",
                    )
                    .attr("data-value", option.value),
                  value: option.kitValue,
                })
                .children(
                  options.optionIcon?.(option.value),
                  select.itemText(h.div).children(option.label),
                  select
                    .itemIndicator({ element: h.span.class("shrink-0 inline-flex"), value: option.kitValue })
                    ?.children(CheckIcon(h)),
                ),
            ),
          ),
        ),
      ),
  });
