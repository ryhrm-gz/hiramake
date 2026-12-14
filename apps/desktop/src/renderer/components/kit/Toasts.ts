import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { ToasterRelay, ToastProvider } from "effect/ui/kit"
import "./Toasts.css"

/**
 * Draws `content` with the app's toast stack beside it. Toasts come from the `Toaster` service
 * (`ShowToast` posts to it), so the component drawing this provides `Toaster.layer`.
 */
export const withToasts = <M, R>(h: Html.H<M>, content: View.Node<M, R>) =>
  ToastProvider(h, {
    props: { limit: 3, timeout: 3000, swipeDirections: ["right"] },
    view: (toasts) =>
      h.div.class("toasts-root").children(
        content,
        ToasterRelay(h, {}),
        toasts.viewport(h.div.class("toasts-viewport")).children(
          toasts.toasts.map((toast) =>
            toasts.root({ element: h.div.class("toast"), toast }).children(
              toasts.content({ element: h.div.class("toast-content"), toast }).children(
                toasts.title({ element: h.strong.class("toast-title"), toast }).children(toast.title),
                toast.description !== undefined &&
                  toasts.description({ element: h.p.class("toast-description"), toast }).children(toast.description),
              ),
              toasts.close({ element: h.button.class("toast-close").attr("aria-label", "Dismiss"), toast })
                .children("×"),
            )
          ),
        ),
      ),
  })
