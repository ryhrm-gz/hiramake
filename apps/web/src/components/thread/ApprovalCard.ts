import { Schema } from "effect";
import { Command } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button, Input } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { type Decision, PendingApproval } from "@hiramake/protocol";
import { type ParsedToolInput, parseToolInput } from "../../parsers/ToolCallParser";
import { AppLocale, t } from "../../services/AppLanguage";
import { RespondToApproval } from "../../services/Commands";
import { withTip } from "../kit/Tip";
import { ApprovalCardEvents, ApprovalCardMessage, ApprovalCardModel } from "./lib/ApprovalCardModel";
import { updateQuestionDraft } from "./lib/questionDrafts";
import { ElicitationCard } from "./ElicitationCard";
import { QuestionCard } from "./QuestionCard";
import { renderToolInput } from "./ToolCallView";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { arrivingCardClass } from "./lib/styles";
import { defineIcon } from "../icon/Icon";
import questionSvg from "../icon/svg/question.svg" with { type: "text" };

const QuestionIcon = defineIcon(questionSvg, { size: 14 });

type H = HtmlNS.H<ApprovalCardMessage>;

/** What a pending approval's card reads. */
export interface ApprovalCardState {
  readonly approval: PendingApproval;
  readonly model: ApprovalCardModel;
  /** Its controls are disabled: resolving, or offline. */
  readonly disabled: boolean;
  readonly language?: Language | undefined;
}

/** The card's box, which rises into place. */
export const approvalCardClass = `border border-ui bg-bg-2 rounded-2xl p-3.5 flex flex-col gap-2.5 ${arrivingCardClass}`;

/** `header`: the mark of what waits for the user, what the card asks for, and the agent's reason. */
export const CardHeader = (h: H, title: string, reason: string | null) =>
  h.header
    .class("flex flex-wrap items-baseline justify-between gap-2")
    .children(
      h.span
        .class("inline-flex items-center gap-2 text-sm font-medium")
        .children(h.span.class("inline-flex text-ye").children(QuestionIcon(h)), title),
      reason !== null && h.span.class("text-xs text-tx-2").children(reason),
    );

/** The note sent with a decline. */
export const DenyReasonInput = (h: H, state: ApprovalCardState, placeholder: string) =>
  Input(h, {
    props: { value: state.model.denyReason, disabled: state.disabled },
    onUpdate: ({ value }) => ApprovalCardMessage.UpdatedDenyReason({ value }),
  })
    .attrs({
      type: "text",
      "aria-label": t(state.language)("approval.denyReasonLabel", { toolName: state.approval.toolName }),
      placeholder,
    })
    .class(inputClass, "flex-1 min-w-40");

const respond = (
  { threadId, approval }: { readonly threadId: string; readonly approval: PendingApproval },
  answer: Omit<Parameters<typeof RespondToApproval.make>[0], "threadId" | "requestId">,
) =>
  RespondToApproval.make({ threadId, requestId: approval.requestId, ...answer }).pipe(
    Command.match({
      onSuccess: () => ApprovalCardMessage.SucceededApproval(),
      onFailure: (err) => ApprovalCardMessage.FailedApproval({ message: err.message }),
    }),
  );

/**
 * Isolated component for a single pending approval so editing a deny reason or
 * question draft does not re-render the timeline, composer, or sibling cards.
 */
export const ApprovalCardNoDeps = Html.component({
  name: "ApprovalCard",
  props: Schema.Struct({
    threadId: Schema.String,
    cwd: Schema.String,
    approval: PendingApproval,
    connected: Schema.Boolean,
  }),
  model: ApprovalCardModel,
  message: ApprovalCardMessage,
  events: ApprovalCardEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({
    denyReason: "",
    questionDrafts: {},
    elicitationDrafts: {},
    resolving: false,
  }),
  update: {
    UpdatedDenyReason: ($, { value }) => $.evolve({ denyReason: value }),
    ClickedApproval: ($, { decision, optionId }) => {
      if (!$.props.connected || $.model.resolving) return $.model;
      const rawReason = decision === "deny" ? $.model.denyReason.trim() : "";
      const message = rawReason === "" ? null : rawReason;
      return $.evolve({ resolving: true })
        .emit(ApprovalCardEvents.ClearedError())
        .run(respond($.props, { decision, message, optionId }));
    },
    SelectedQuestionOption: ($, { questionIndex, label, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect
              ? {
                  ...cur,
                  selected: checked ? [...cur.selected, label] : cur.selected.filter((l) => l !== label),
                }
              : { ...cur, selected: [label], useOther: false },
          ),
      }),
    ToggledQuestionOther: ($, { questionIndex, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect ? { ...cur, useOther: checked } : { ...cur, selected: [], useOther: true },
          ),
      }),
    UpdatedQuestionOtherText: ($, { questionIndex, multiSelect, value }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect
              ? { ...cur, otherText: value, useOther: value.trim() !== "" ? true : cur.useOther }
              : { ...cur, selected: [], useOther: true, otherText: value },
          ),
      }),
    SubmittedQuestionAnswers: ($, { answers }) => {
      if (!$.props.connected || $.model.resolving) return $.model;
      return $.evolve({ resolving: true })
        .emit(ApprovalCardEvents.ClearedError())
        .run(respond($.props, { decision: "allow", message: null, answers }));
    },
    UpdatedElicitationField: ($, { index, values }) =>
      $.evolve({ elicitationDrafts: (prev) => ({ ...prev, [String(index)]: values }) }),
    SubmittedElicitation: ($, { content }) => {
      if (!$.props.connected || $.model.resolving) return $.model;
      return $.evolve({ resolving: true })
        .emit(ApprovalCardEvents.ClearedError())
        .run(respond($.props, { decision: "allow", message: null, content }));
    },
    // The card goes once `/events` tells of it. Until then it can't be answered again.
    SucceededApproval: ($) => $.model,
    FailedApproval: ($, { message }) => $.evolve({ resolving: false }).emit(ApprovalCardEvents.Failed({ message })),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const { approval, connected, cwd } = h.props;
    const state: ApprovalCardState = { approval, model, disabled: model.resolving || !connected, language: lang };
    if (approval.elicitation !== undefined) return ElicitationCard(h, state, approval.elicitation);
    const parsed = parseToolInput(approval.toolName, approval.inputJson);
    return parsed._tag === "AskQuestion"
      ? QuestionCard(h, state, parsed.questions)
      : ToolApprovalCard(h, state, parsed, cwd);
  },
});

/**
 * ```
 * div approval-card
 * ├─ header approval-header  tool name, reason
 * ├─ input (renderToolInput)
 * ├─ div approval-hints      what each option means
 * └─ div approval-actions
 *    ├─ DenyReasonInput
 *    └─ ApprovalOptionButtons | AllowDenyButtons
 * ```
 */
const ToolApprovalCard = (h: H, state: ApprovalCardState, parsed: ParsedToolInput, cwd: string) => {
  const { approval, language } = state;
  const tr = t(language);
  const options = approval.options ?? [];
  const optionsWithDescriptions = options.filter((opt) => opt.description !== undefined && opt.description !== "");
  return h.div.class(approvalCardClass).children(
    CardHeader(h, tr("approval.title", { toolName: approval.toolName }), approval.reason),
    renderToolInput(h, { inputJson: approval.inputJson, cwd, parsed, language }),
    optionsWithDescriptions.length > 0 &&
      h.div
        .attr("data-testid", "approval-option-hints")
        .class("flex flex-wrap gap-1.5 text-2xs text-tx-2")
        .children(
          optionsWithDescriptions.map((opt) =>
            h.span.key(`hint-${opt.id}`).children(`${opt.label}: ${opt.description}`),
          ),
        ),
    h.div
      .class("flex flex-wrap items-center gap-2")
      .children(
        DenyReasonInput(h, state, tr("approval.denyReasonPlaceholder")),
        options.length > 0 ? ApprovalOptionButtons(h, state) : AllowDenyButtons(h, state),
      ),
  );
};

/** One button per option the agent offers, with its description as a tooltip. */
const ApprovalOptionButtons = (h: H, state: ApprovalCardState) => {
  const { approval, model, disabled, language } = state;
  const tr = t(language);
  return (approval.options ?? []).map((opt) => {
    const decision: Decision = opt.kind === "reject_once" || opt.kind === "reject_always" ? "deny" : "allow";
    const tone = opt.kind === "allow_once" ? "primary" : opt.kind === "allow_always" ? "secondary" : "danger";
    const button = Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({
        decision,
        optionId: opt.id,
      }),
    })
      .class(buttonClass(tone))
      .children(model.resolving ? tr("approval.sending") : opt.label);
    return opt.description === undefined || opt.description === ""
      ? button.key(opt.id)
      : withTip(h, {
          key: `option:${approval.requestId}:${opt.id}`,
          label: opt.description,
          side: "top",
          describesTrigger: true,
          trigger: button,
        });
  });
};

/** Allow and Deny, for what offers no options of its own. */
export const AllowDenyButtons = (h: H, { model, disabled, language }: ApprovalCardState) => {
  const tr = t(language);
  return [
    Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({ decision: "allow" }),
    })
      .key("allow")
      .class(buttonClass("primary"))
      .children(model.resolving ? tr("approval.sending") : tr("approval.allow")),
    Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({ decision: "deny" }),
    })
      .key("deny")
      .class(buttonClass("danger"))
      .children(model.resolving ? tr("approval.sending") : tr("approval.deny")),
  ];
};
