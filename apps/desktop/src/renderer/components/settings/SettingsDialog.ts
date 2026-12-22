import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button, Dialog } from "effect/ui/kit";
import { CloseIcon } from "../icon/glyphs";
import { dialogPopupClass, fadeClass, roundQuietButtonClass } from "../kit/lib/styles";

/**
 * The settings' modal window. Escape, a press outside and the close button ask to close it.
 *
 * ```
 * div portal (while open)
 * ├─ div backdrop
 * └─ div viewport
 *    └─ div popup "設定"
 *       ├─ content
 *       └─ button "設定を閉じる"
 * ```
 */
export const SettingsDialog = <M, R>(
  h: Html.H<M>,
  options: {
    readonly open: boolean;
    readonly onClose: M;
    readonly content: () => View.Node<M, R>;
  },
) =>
  Dialog(h, {
    key: "settings",
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.class("contents").children(
        dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("fixed inset-0 bg-scrim", fadeClass)),
          // The title bar behind must not drag the window through the dialog.
          dialog
            .viewport(h.div.class("fixed inset-0 flex items-center justify-center p-7 [-webkit-app-region:no-drag]"))
            .children(
              dialog
                .popup(
                  h.div
                    .attr("aria-label", "設定")
                    .class(
                      "relative flex w-full max-w-280 h-full max-h-200 overflow-hidden rounded-2xl border border-ui-2 bg-bg text-tx shadow-menu outline-none",
                      dialogPopupClass,
                    ),
                )
                .children(
                  options.content(),
                  Button(h, { element: dialog.close(h.button) })
                    .attr("aria-label", "設定を閉じる")
                    .class("absolute top-3.5 right-3.5", roundQuietButtonClass)
                    .children(CloseIcon(h)),
                ),
            ),
        ),
      ),
  });
