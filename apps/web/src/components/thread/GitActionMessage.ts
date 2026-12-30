import { Schema } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { GitAction } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { gitOperationLabel } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { edgeIconButtonClass } from "../kit/lib/styles";
import { ShowGitPrompt } from "./lib/GitPromptMounts";
import { userCardClass, userEntryClass } from "./lib/styles";
import infoSvg from "@hiramake/design/icons/info.svg" with { type: "text" };

const InfoIcon = defineIcon(infoSvg, { size: 16 });

/** On the card's edge. */
const buttonPlaceClass = "absolute -left-2.5 inset-y-0 my-auto";

const GitActionMessageMessage = UiSchema.TaggedEnum({
  ClickedPrompt: {},
  ClosedPrompt: {},
});

/**
 * A git action the user sent, or had an agent in another app send: only its name, in a card. A press on the button at
 * the card's edge shows the prompt the agent got, and another hides it. The app draws it (`GitPromptPopover.swift`).
 *
 * ```
 * article
 * ├─ button info
 * ├─ span (while open)  ShowGitPrompt
 * ├─ span who sent it
 * └─ name
 * ```
 */
export const GitActionMessage = Html.component({
  name: "GitActionMessage",
  props: Schema.Struct({ action: GitAction, prompt: Schema.String, fromApp: Schema.optional(Schema.String) }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: GitActionMessageMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedPrompt: ($) => $.evolve({ open: !$.model.open }),
    ClosedPrompt: ($) => $.evolve({ open: false }),
  },
  view: (h, { open }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { fromApp } = h.props;
    return h.article.class("relative mb-1", userEntryClass, userCardClass).children(
      h.span
        .attr("data-testid", "msg-role")
        .class(fromApp !== undefined ? "block mb-1 text-xs text-tx-2" : "sr-only")
        .children(fromApp !== undefined ? tr("thread.fromApp", { app: fromApp }) : tr("thread.you")),
      Button(h, { onPress: GitActionMessageMessage.ClickedPrompt() })
        .attrs({
          "aria-label": tr("thread.showSystemPrompt"),
          "aria-haspopup": "dialog",
          "aria-expanded": open ? "true" : "false",
        })
        .class(edgeIconButtonClass, buttonPlaceClass)
        .children(InfoIcon(h)),
      // As large as the button, which shrinks under a press.
      open &&
        h.span
          .class("pointer-events-none size-5", buttonPlaceClass)
          .onMount(
            ShowGitPrompt({ id: h.id("prompt"), text: h.props.prompt }).pipe(
              Mount.map(() => GitActionMessageMessage.ClosedPrompt()),
            ),
          ),
      gitOperationLabel(h.props.action, lang),
    );
  },
});
