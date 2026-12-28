import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { CloseIcon } from "../icon/glyphs";
import { closeButtonClass } from "../kit/lib/styles";
import { errorNoticeClass } from "./lib/styles";

/** `div`: an action's error, with a button that dismisses it. */
export const ErrorAlert = <M>(h: Html.H<M>, error: string, onDismiss: M, language?: Language) =>
  h.div
    .attr("role", "alert")
    .class("py-2 pl-3 pr-2 flex items-start justify-between gap-3", errorNoticeClass)
    .children(
      h.span.class("min-w-0 wrap-anywhere").children(error),
      Button(h, { onPress: onDismiss })
        .class(closeButtonClass("danger"))
        .attr("aria-label", t(language)("thread.dismissError"))
        .children(CloseIcon(h)),
    );
