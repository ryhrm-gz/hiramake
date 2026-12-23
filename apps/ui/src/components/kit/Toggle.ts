import type { Html } from "effect/ui/html";
import { Switch } from "effect/ui/kit";

/** A kit `Switch` drawn as the app's sliding on/off control. Name it with a `<label>` around it. */
export const toggleSwitch = <M>(
  h: Html.H<M>,
  options: {
    readonly checked: boolean;
    readonly disabled?: boolean | undefined;
    readonly onToggle: (checked: boolean) => M;
  },
) =>
  Switch(h, {
    props: { checked: options.checked, disabled: options.disabled === true },
    onToggle: ({ checked }) => options.onToggle(checked),
    view: (parts) =>
      parts
        .root(
          h.button.class(
            "shrink-0 inline-flex items-center w-8 h-5 p-0.5 rounded-full bg-ui-3 cursor-pointer transition-colors duration-250 ease-smooth-out data-checked:bg-bl focus-visible:outline-2 focus-visible:outline-bl focus-visible:outline-offset-1 data-disabled:cursor-not-allowed data-disabled:opacity-45",
          ),
        )
        .children(
          parts.thumb(
            h.span.class(
              "size-4 rounded-full bg-paper transition-[translate] duration-250 ease-smooth-out motion-reduce:transition-none data-checked:translate-x-3",
            ),
          ),
        ),
  });
