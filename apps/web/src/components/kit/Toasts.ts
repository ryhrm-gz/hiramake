import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { CloseIcon } from "../icon/glyphs";
import { closeButtonClass } from "./lib/styles";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ToasterRelay, ToastProvider } from "effect/ui/kit";

/**
 * A toast: stacked behind the newest one by its index, and fanned out while the viewport is expanded.
 * The kit gives each toast its index, offset and swipe movement as CSS variables. It rises into place from
 * `--toast-rise` below, a little smaller by `--toast-shrink`, and only fades as it leaves.
 */
const toastClass = [
  "absolute inset-x-0 bottom-0 flex items-start gap-2 py-2.5 px-3 border border-ui-2 rounded-xl bg-bg-2 text-tx shadow-popup",
  "[translate:var(--toast-swipe-movement-x,0px)_calc(var(--toast-index)*-6px+var(--toast-rise,0px))] [scale:calc(1-var(--toast-index)*0.04-var(--toast-shrink,0))]",
  "group-data-expanded/toasts:[translate:var(--toast-swipe-movement-x,0px)_calc(var(--toast-offset-y)*-1-var(--toast-index)*8px+var(--toast-rise,0px))] group-data-expanded/toasts:[scale:calc(1-var(--toast-shrink,0))]",
  "transition-[translate,scale,opacity,filter] duration-350 ease-smooth-out data-ending-style:duration-250 motion-reduce:transition-opacity",
  "data-starting-style:[--toast-rise:16px] data-starting-style:[--toast-shrink:0.03] data-starting-style:blur-[2px] data-starting-style:opacity-0 data-ending-style:opacity-0 data-limited:opacity-0",
].join(" ");

/**
 * Draws `content` with the app's toast stack beside it. Toasts come from the `Toaster` service
 * (`ShowToast` posts to it), so the component drawing this provides `Toaster.layer`.
 */
export const withToasts = <M, R>(h: Html.H<M>, content: View.Node<M, R>, language?: Language) =>
  ToastProvider(h, {
    props: { limit: 3, timeout: 3000, swipeDirections: ["right"] },
    view: (toasts) =>
      h.div.class("contents").children(
        content,
        ToasterRelay(h, {}),
        toasts
          .viewport(
            h.div.class(
              "group/toasts fixed inset-auto end-4 bottom-[calc(var(--toast-lift)+16px)] z-100 w-80 outline-none",
            ),
          )
          .children(
            toasts.toasts.map((toast) =>
              toasts.root({ element: h.div.class(toastClass), toast }).children(
                toasts
                  .content({
                    element: h.div.class(
                      "flex-1 min-w-0 flex flex-col gap-0.5 group-not-data-expanded/toasts:data-behind:opacity-0",
                    ),
                    toast,
                  })
                  .children(
                    toasts.title({ element: h.strong.class("text-sm font-semibold"), toast }).children(toast.title),
                    toast.description !== undefined &&
                      toasts
                        .description({ element: h.p.class("text-xs text-tx-2 wrap-anywhere"), toast })
                        .children(toast.description),
                  ),
                toasts
                  .close({
                    element: h.button.class(closeButtonClass()).attr("aria-label", t(language)("common.close")),
                    toast,
                  })
                  .children(CloseIcon(h)),
              ),
            ),
          ),
      ),
  });
