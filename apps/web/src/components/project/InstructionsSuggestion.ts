import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { SettleSuggestion } from "../../services/ProjectCommands";
import { askActionsClass, askCardClass, AskHeader, askInsetClass } from "../kit/AskCard";
import { buttonClass } from "../kit/lib/styles";
import { TimelineProject } from "./lib/threadProject";

const InstructionsSuggestionMessage = UiSchema.TaggedEnum({
  Clicked: { add: Schema.Boolean },
  SucceededChange: {},
  FailedChange: { message: Schema.String },
});

/**
 * What the lead of a project would like every agent of it to be told, which only the user can put into the project's
 * instructions.
 *
 * ```
 * section
 * ├─ AskHeader
 * ├─ p  the text
 * ├─ div  the buttons, or what the user decided
 * └─ p  (what went wrong)
 * ```
 */
export const InstructionsSuggestionNoDeps = Html.component({
  name: "InstructionsSuggestion",
  props: Schema.Struct({
    suggestionId: Schema.String,
    text: Schema.String,
    project: Schema.optional(TimelineProject),
  }),
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: InstructionsSuggestionMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ error: null }),
  update: {
    Clicked: ($, { add }) =>
      $.props.project === undefined
        ? $.model
        : $.evolve({ error: null }).run(
            SettleSuggestion.make({
              projectId: $.props.project.projectId,
              suggestionId: $.props.suggestionId,
              add,
            }).pipe(
              Command.match({
                onSuccess: () => InstructionsSuggestionMessage.SucceededChange(),
                onFailure: (err) => InstructionsSuggestionMessage.FailedChange({ message: err.message }),
              }),
            ),
          ),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, { error }) => {
    const tr = t(h.reads.lang);
    const { suggestionId, text, project } = h.props;
    const added = project?.suggestions.find((suggestion) => suggestion.suggestionId === suggestionId)?.added;
    const disabled = project?.connected !== true || h.isRunning(SettleSuggestion);
    const button = (add: boolean, label: string) =>
      Button(h, { props: { disabled }, onPress: InstructionsSuggestionMessage.Clicked({ add }) })
        .key(add ? "add" : "decline")
        .class(buttonClass(add ? "primary" : "quiet", "sm"))
        .children(label);
    return h.section
      .attr("aria-label", tr("project.suggestionTitle"))
      .class(askCardClass)
      .children(
        AskHeader(h, { title: tr("project.suggestionTitle"), waits: added === null && project !== undefined }),
        h.p.class("text-sm leading-[1.55] whitespace-pre-wrap wrap-anywhere", askInsetClass).children(text),
        added === null &&
          h.div
            .class(askActionsClass, askInsetClass)
            .children(button(false, tr("project.decline")), button(true, tr("project.addSuggestion"))),
        added != null &&
          h.p
            .class("text-end text-xs text-tx-2", askInsetClass)
            .children(added ? tr("project.suggestionAdded") : tr("project.declined")),
        error !== null &&
          h.p.attr("role", "alert").class("text-xs text-re-tx wrap-anywhere", askInsetClass).children(error),
      );
  },
});
