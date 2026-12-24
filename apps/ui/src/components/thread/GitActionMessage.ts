import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover } from "effect/ui/kit";
import { GitAction } from "@hiramake/protocol";
import { GIT_OPERATION_LABELS } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { popupMotionClass, quietIconPressClass } from "../kit/lib/styles";
import { TIMELINE_ID, userCardClass } from "./lib/styles";
import infoSvg from "@tabler/icons/outline/info-small.svg" with { type: "text" };

const InfoIcon = defineIcon(infoSvg, { size: 16 });

const GitActionMessageMessage = UiSchema.TaggedEnum({
  RequestedOpenPrompt: {},
  RequestedClosePrompt: {},
});

/**
 * A git action the user sent: only its name, in a card as wide as that. The prompt the agent got shows while the pointer
 * is on the button at the card's edge, or once that is pressed.
 *
 * ```
 * article
 * ├─ button info
 * ├─ div portal (while open)
 * │  └─ div positioner
 * │     └─ div popup
 * │        ├─ h2
 * │        └─ div prompt
 * └─ name
 * ```
 */
export const GitActionMessage = Html.component({
  name: "GitActionMessage",
  props: Schema.Struct({ action: GitAction, prompt: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: GitActionMessageMessage,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenPrompt: ($) => $.evolve({ open: true }),
    RequestedClosePrompt: ($) => $.evolve({ open: false }),
  },
  view: (h, { open }) =>
    Popover(h, {
      props: { open, side: "top", align: "start", sideOffset: 6, collisionBoundary: { id: TIMELINE_ID } },
      onEmit: {
        RequestedOpen: () => GitActionMessageMessage.RequestedOpenPrompt(),
        RequestedClose: () => GitActionMessageMessage.RequestedClosePrompt(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.article.class("relative w-fit max-w-full", userCardClass).children(
          h.span.attr("data-testid", "msg-role").class("sr-only").children("あなた"),
          popover
            .trigger({ element: h.button, openOnHover: true, delay: 150, closeDelay: 150 })
            .attr("aria-label", "システム指示を表示")
            .class(
              "absolute -left-2.5 inset-y-0 my-auto size-5 inline-flex items-center justify-center rounded-full border border-ui-2 bg-bg-2 text-tx-2 cursor-pointer enabled:hover:bg-ui enabled:hover:text-tx focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-bl",
              quietIconPressClass,
            )
            .children(InfoIcon(h)),
          popover.portal(h.div)?.children(
            popover
              .positioner(h.div)
              .class("z-50")
              .children(
                popover
                  .popup(h.div)
                  .class(
                    "w-96 max-w-(--available-width) max-h-[min(--spacing(80),var(--available-height))] overflow-y-auto overscroll-contain py-3 px-3.5 rounded-xl border border-ui-2 bg-bg-2 text-tx-2 text-xs shadow-popup outline-none",
                    popupMotionClass,
                  )
                  .children(
                    popover.title(h.h2).class("mb-2 font-medium").children("システム指示"),
                    h.div
                      .class("font-mono leading-[1.55] whitespace-pre-wrap wrap-anywhere")
                      .children(h.props.prompt),
                  ),
              ),
          ),
          GIT_OPERATION_LABELS[h.props.action],
        ),
    }),
});
