import { MenuAction } from "@hiramake/protocol/window";
import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import chevronDownSvg from "@hiramake/design/icons/chevron-down.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { menuItem, ShowMenu } from "./lib/ShowMenu";
import { selectTriggerClass } from "./lib/styles";

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14 });

const SelectMenuOption = Schema.Struct({ value: Schema.String, label: Schema.String });
type SelectMenuOption = typeof SelectMenuOption.Type;

const SelectMenuMessage = UiSchema.TaggedEnum({
  ClickedSelect: {},
  Acted: { action: MenuAction },
});

export const SelectMenuEvents = UiSchema.TaggedEnum({
  Picked: { value: Schema.String },
});

/**
 * A button with the picked option, and the menu to pick another from, which the app draws (`PageMenu.swift`).
 * The value stays the caller's: it passes `value` and stores what `Picked` reports. Draw it with {@link selectMenu}.
 *
 * ```
 * button
 * ├─ span  the picked option
 * ├─ chevron
 * └─ span (while open)  ShowMenu
 * ```
 */
export const SelectMenu = Html.component({
  name: "SelectMenu",
  props: Schema.Struct({
    /** What the options are for. */
    label: Schema.String,
    value: Schema.String,
    /** With a line between them. */
    groups: Schema.Array(Schema.Array(SelectMenuOption)),
    disabled: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SelectMenuMessage,
  events: SelectMenuEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedSelect: ($) => $.evolve({ open: !$.model.open }),
    Acted: ($, { action }) => {
      const closed = $.evolve({ open: false });
      return action._tag === "Closed" || action.value === $.props.value
        ? closed
        : closed.emit(SelectMenuEvents.Picked({ value: action.value }));
    },
  },
  view: (h, { open }) => {
    const { label, value, groups, disabled = false } = h.props;
    const picked = groups.flat().find((option) => option.value === value)?.label ?? "";
    return Button(h, { props: { disabled }, onPress: SelectMenuMessage.ClickedSelect() })
      .attrs({ "aria-label": `${label}: ${picked}`, "aria-haspopup": "menu", "aria-expanded": open ? "true" : "false" })
      .class("relative", selectTriggerClass)
      .children(
        h.span.class("flex-1 min-w-0 truncate").children(picked),
        ChevronIcon(h).class("shrink-0"),
        open &&
          h.span.class("absolute inset-0 pointer-events-none").onMount(
            ShowMenu({
              id: h.id("menu"),
              menu: {
                groups: groups.map((options) =>
                  options.map((option) => menuItem({ ...option, picked: option.value === value })),
                ),
                width: null,
                side: "bottom",
              },
            }).pipe(Mount.map((action) => SelectMenuMessage.Acted({ action }))),
          ),
      );
  },
});

/**
 * A select: `selectMenu(h, { key, label, value, options, onPick })`, or with `groups` of options. `label` is only for
 * screen readers. `fieldClass` styles the wrapper the way the caller's form does. The button is as wide as its value.
 */
export const selectMenu = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    readonly disabled?: boolean | undefined;
    readonly fieldClass?: string | undefined;
    readonly onPick: (value: string) => M;
  } & (
    | { readonly options: ReadonlyArray<SelectMenuOption> }
    | { readonly groups: ReadonlyArray<ReadonlyArray<SelectMenuOption>> }
  ),
) =>
  h.div.class(options.fieldClass).children(
    SelectMenu(h, {
      key: options.key,
      props: {
        label: options.label,
        value: options.value,
        groups: "groups" in options ? options.groups : [options.options],
        disabled: options.disabled,
      },
      onEmit: { Picked: ({ value }) => options.onPick(value) },
    }),
  );
