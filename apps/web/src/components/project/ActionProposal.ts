import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { ProjectAction } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { SettleProjectActions } from "../../services/ProjectCommands";
import { ActionsProposedItem } from "../../state/Timeline";
import { askActionsClass, askCardClass, AskHeader, askInsetClass, askNoteClass } from "../kit/AskCard";
import { buttonClass } from "../kit/lib/styles";
import { type SettledActionView, TimelineProject } from "./lib/threadProject";

type ProposedAction = ActionsProposedItem["actions"][number];

const ActionProposalMessage = UiSchema.TaggedEnum({
  ClickedSettle: { actionIds: Schema.NonEmptyArray(Schema.String), approved: Schema.Boolean },
  SucceededChange: {},
  FailedChange: { message: Schema.String },
});
type ActionProposalMessage = typeof ActionProposalMessage.Type;

type H = Html.H<ActionProposalMessage>;

const detailText = (action: ProjectAction): string | null => {
  switch (action._tag) {
    case "UpdateProject": {
      const parts = [action.appendInstructions, action.patch.instructions, action.patch.goal, action.patch.name].filter(
        (part): part is string => part !== undefined && part.trim() !== "",
      );
      return parts.length > 0 ? parts.join("\n") : null;
    }
    case "AddRepository":
      return action.path;
    default:
      return null;
  }
};

const ActionRow = (
  h: H,
  proposed: ProposedAction,
  {
    state,
    alone,
    disabled,
    language,
  }: {
    readonly state: SettledActionView | undefined;
    readonly alone: boolean;
    readonly disabled: boolean;
    readonly language?: Language | undefined;
  },
) => {
  const tr = t(language);
  const { actionId, summary, reason, action } = proposed;
  const detail = detailText(action);
  const decision = state?.decision;
  const outcome = state?.outcome ?? null;
  const button = (approved: boolean, label: string) =>
    Button(h, {
      props: { disabled },
      onPress: ActionProposalMessage.ClickedSettle({ actionIds: [actionId], approved }),
    })
      .key(approved ? "approve" : "decline")
      .class(buttonClass(approved ? (alone ? "primary" : "secondary") : "quiet", "sm"))
      .children(label);

  return h.li
    .key(actionId)
    .class("flex flex-col gap-1.5 py-2 border-t border-ui first:border-t-0 first:pt-0", askInsetClass)
    .children(
      h.p.class("text-sm font-medium text-tx wrap-anywhere").children(summary),
      reason !== "" && h.p.class("text-xs leading-[1.5] text-tx-2 whitespace-pre-wrap wrap-anywhere").children(reason),
      detail !== null &&
        h.p
          .class("text-xs leading-[1.5] text-tx bg-bg rounded-lg px-2.5 py-1.5 whitespace-pre-wrap wrap-anywhere")
          .children(detail),
      decision === null &&
        h.div
          .class(askActionsClass)
          .children(button(false, tr("project.declineAction")), button(true, tr("project.approveAction"))),
      decision === "declined" && h.p.class("text-end text-xs text-tx-2").children(tr("project.actionDeclined")),
      decision === "approved" &&
        h.p
          .class("text-end text-xs wrap-anywhere", outcome?._tag === "Failed" ? "text-re-tx" : "text-gr-tx")
          .children(
            outcome?._tag === "Failed"
              ? `${tr("project.actionFailed")}: ${outcome.error}`
              : tr("project.actionApproved"),
          ),
    );
};

/**
 * High-impact actions that the lead of a project proposes for the user to approve before the server runs them.
 *
 * ```
 * section
 * ├─ AskHeader
 * ├─ ul
 * │  └─ ActionRow (one per proposed action)
 * ├─ p  (what went wrong)
 * └─ div
 *    ├─ p  (what the lead does next)
 *    └─ button (approve all, with more than one pending)
 * ```
 */
export const ActionProposalNoDeps = Html.component({
  name: "ActionProposal",
  props: Schema.Struct({
    note: Schema.String,
    actions: ActionsProposedItem.fields.actions,
    project: Schema.optional(TimelineProject),
  }),
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: ActionProposalMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ error: null }),
  update: {
    ClickedSettle: ($, { actionIds, approved }) =>
      $.props.project === undefined
        ? $.model
        : $.evolve({ error: null }).run(
            SettleProjectActions.make({
              projectId: $.props.project.projectId,
              actionIds,
              approved,
            }).pipe(
              Command.match({
                onSuccess: () => ActionProposalMessage.SucceededChange(),
                onFailure: (err) => ActionProposalMessage.FailedChange({ message: err.message }),
              }),
            ),
          ),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, { error }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { note, actions, project } = h.props;
    const disabled = project?.connected !== true || h.isRunning(SettleProjectActions);
    const stateOf = (actionId: string) => project?.actions.find((action) => action.actionId === actionId);
    const pendingIds = actions
      .map(({ actionId }) => actionId)
      .filter((actionId) => stateOf(actionId)?.decision === null);
    const title = actions.length > 1 ? tr("project.actionProposalTitleMany") : tr("project.actionProposalTitle");
    return h.section
      .attr("aria-label", title)
      .class(askCardClass)
      .children(
        AskHeader(h, { title, waits: pendingIds.length > 0 && project !== undefined }),
        h.ul.class("flex flex-col").children(
          actions.map((proposed) =>
            ActionRow(h, proposed, {
              state: stateOf(proposed.actionId),
              alone: pendingIds.length === 1,
              disabled,
              language: lang,
            }),
          ),
        ),
        error !== null &&
          h.p.attr("role", "alert").class("text-xs text-re-tx wrap-anywhere", askInsetClass).children(error),
        (note !== "" || pendingIds.length > 1) &&
          h.div.class(pendingIds.length > 1 ? askActionsClass : "mt-1", askInsetClass).children(
            note !== "" && h.p.class("flex-1 min-w-0", askNoteClass).children(tr("project.nextStep", { note })),
            pendingIds.length > 1 &&
              Button(h, {
                props: { disabled },
                onPress: ActionProposalMessage.ClickedSettle({
                  actionIds: pendingIds as [string, ...Array<string>],
                  approved: true,
                }),
              })
                .class("shrink-0", buttonClass("primary", "sm"))
                .children(tr("project.approveAllActions")),
          ),
      );
  },
});
