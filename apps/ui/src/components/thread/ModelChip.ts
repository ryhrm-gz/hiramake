import type { Html } from "effect/ui/html";
import { formatModelMention, type ModelMention, splitModelMentions } from "@hiramake/protocol";
import type { ComposerAgent } from "@hiramake/protocol/window";
import { ProviderLogo } from "../icon/ProviderLogo";
import { mentionedName } from "./lib/modelMenu";

/** The text with a chip for each model that it names. */
export const MentionText = <M>(h: Html.H<M>, text: string, mentionable: ReadonlyArray<ComposerAgent>) =>
  splitModelMentions(text).map((part, index) =>
    typeof part === "string" ? part : ModelChip(h, part, mentionable).key(`model-${index}`),
  );

/**
 * `span`: a model as the composer draws it (`MentionChip.swift`), its provider's logo and its name. The mention itself
 * takes no room, but is what is copied.
 */
const ModelChip = <M>(h: Html.H<M>, mention: ModelMention, mentionable: ReadonlyArray<ComposerAgent>) =>
  h.span
    .attrs({ "data-testid": "model-chip", title: mention.model })
    .class(
      "inline-flex items-center gap-1 h-5 max-w-full px-1.75 rounded-full border border-ui-2 bg-ui text-tx text-sm leading-none align-middle",
    )
    .children(
      ProviderLogo(h, mention.provider, { size: "12px" }),
      h.span.attr("aria-hidden", "true").class("text-[0px]").children(formatModelMention(mention)),
      h.span.class("min-w-0 truncate leading-normal select-none").children(mentionedName(mentionable, mention)),
    );
