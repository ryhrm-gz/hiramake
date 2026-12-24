import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { GitAction } from "@hiramake/protocol";
import { GIT_OPERATION_LABELS } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { quietIconPressClass } from "../kit/lib/styles";
import { ShowGitPrompt } from "./lib/GitPromptMounts";
import { userCardClass } from "./lib/styles";
import infoSvg from "../icon/svg/info.svg" with { type: "text" };

const InfoIcon = defineIcon(infoSvg, { size: 16 });

/** On the card's edge. */
const buttonPlaceClass = "absolute -left-2.5 inset-y-0 my-auto size-5";

const GitActionMessageMessage = UiSchema.TaggedEnum({
  ClickedPrompt: {},
  ClosedPrompt: {},
});

/**
 * A git action the user sent: only its name, in a card as wide as that. A press on the button at
 * the card's edge shows the prompt the agent got, and another hides it. The app draws it (`GitPromptPopover.swift`).
 *
 * ```
 * article
 * ├─ button info
 * ├─ span (while open)  ShowGitPrompt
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
    ClickedPrompt: ($) => $.evolve({ open: !$.model.open }),
    ClosedPrompt: ($) => $.evolve({ open: false }),
  },
  view: (h, { open }) =>
    h.article.class("relative w-fit max-w-full", userCardClass).children(
      h.span.attr("data-testid", "msg-role").class("sr-only").children("あなた"),
      Button(h, { onPress: GitActionMessageMessage.ClickedPrompt() })
        .attrs({
          "aria-label": "システム指示を表示",
          "aria-haspopup": "dialog",
          "aria-expanded": open ? "true" : "false",
        })
        .class(
          "inline-flex items-center justify-center rounded-full border border-ui-2 bg-bg-2 text-tx-2 cursor-pointer enabled:hover:bg-ui enabled:hover:text-tx focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-bl",
          buttonPlaceClass,
          quietIconPressClass,
        )
        .children(InfoIcon(h)),
      // As large as the button, which shrinks under a press.
      open &&
        h.span
          .class("pointer-events-none", buttonPlaceClass)
          .onMount(
            ShowGitPrompt({ id: h.id("prompt"), text: h.props.prompt }).pipe(
              Mount.map(() => GitActionMessageMessage.ClosedPrompt()),
            ),
          ),
      GIT_OPERATION_LABELS[h.props.action],
    ),
});
