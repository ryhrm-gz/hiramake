import type { Html } from "effect/ui/html";
import { Checkbox } from "effect/ui/kit";
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { focusRingClass } from "./lib/styles";

const CheckIcon = defineIcon(checkSvg, { size: 12 });

/**
 * A kit `Checkbox` drawn as the app's box with a tick. Name it with a `<label>` around it:
 * `h.label.children(checkbox(h, { key, checked, onToggle }), "Text")`. A view drawing several
 * gives each a stable `key`.
 */
export const checkbox = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly checked: boolean;
    readonly disabled?: boolean | undefined;
    readonly onToggle: (checked: boolean) => M;
  },
) =>
  Checkbox(h, {
    key: options.key,
    props: { checked: options.checked, disabled: options.disabled === true },
    onEmit: { Toggled: ({ checked }) => options.onToggle(checked) },
    view: (box) =>
      box
        .root(
          h.button.class(
            "shrink-0 inline-grid place-items-center mt-0.5 border border-ui-2 rounded-sm bg-bg cursor-pointer size-3.75 data-checked:bg-cy data-checked:border-cy data-disabled:cursor-not-allowed data-disabled:opacity-45",
            focusRingClass,
          ),
        )
        .children(
          box
            .indicator(h.span.class("inline-flex text-bg data-unchecked:invisible").attr("aria-hidden", "true"))
            .children(CheckIcon(h)),
        ),
  });
