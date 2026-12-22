import type { Html } from "effect/ui/html";
import { Input } from "effect/ui/kit";
import searchSvg from "@tabler/icons/outline/search.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";

const SearchIcon = defineIcon(searchSvg, { size: 14 });

/** A small text field that filters the list under it, with a magnifier before its text. */
export const searchField = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly placeholder: string;
    readonly value: string;
    readonly onUpdate: (value: string) => M;
  },
) =>
  h.label
    .class(
      "shrink-0 flex items-center gap-1.5 h-7 px-2 rounded-lg border border-ui-2 bg-bg text-tx-2 cursor-text focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-bl",
    )
    .children(
      SearchIcon(h),
      Input(h, { props: { value: options.value }, onUpdate: ({ value }) => options.onUpdate(value) })
        .attrs({
          type: "search",
          "aria-label": options.label,
          placeholder: options.placeholder,
          spellcheck: "false",
        })
        .class("flex-1 min-w-0 bg-transparent text-xs text-tx outline-none placeholder:text-tx-2"),
    );
