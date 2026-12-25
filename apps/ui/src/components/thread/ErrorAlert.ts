import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { CloseIcon } from "../icon/glyphs";

/** `div`: an action's error, with a button that dismisses it. */
export const ErrorAlert = <M>(h: Html.H<M>, error: string, onDismiss: M) =>
  h.div
    .attr("role", "alert")
    .class(
      "py-2 pl-3 pr-2 rounded-xl bg-re-bg border border-re-ui text-re-tx text-sm flex items-start justify-between gap-3",
    )
    .children(
      h.span.class("min-w-0 wrap-anywhere").children(error),
      Button(h, { onPress: onDismiss })
        .class("shrink-0 inline-flex p-0.5 cursor-pointer")
        .attr("aria-label", "エラーを閉じる")
        .children(CloseIcon(h)),
    );
