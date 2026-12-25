import { Schema } from "effect";
import { Command } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button, Input } from "effect/ui/kit";
import { type Decision, PendingApproval } from "@hiramake/protocol";
import { type ParsedToolInput, parseToolInput } from "../../parsers/ToolCallParser";
import { RespondToApproval } from "../../services/Commands";
import { withTip } from "../kit/Tip";
import { ApprovalCardEvents, ApprovalCardMessage, ApprovalCardModel } from "./lib/ApprovalCardModel";
import { updateQuestionDraft } from "./lib/questionDrafts";
import { QuestionCard } from "./QuestionCard";
import { renderToolInput } from "./ToolCallView";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { arrivingCardClass } from "./lib/styles";

export { ApprovalCardEvents, ApprovalCardMessage, ApprovalCardModel };

type H = HtmlNS.H<ApprovalCardMessage>;

/** What a pending approval's card reads. */
export interface ApprovalCardState {
  readonly approval: PendingApproval;
  readonly model: ApprovalCardModel;
  /** Its answer is being sent. */
  readonly resolving: boolean;
  /** Its controls are disabled: resolving, or offline. */
  readonly disabled: boolean;
}

/** The note sent with a decline. */
export const DenyReasonInput = (h: H, state: ApprovalCardState, placeholder: string) =>
  Input(h, {
    props: { value: state.model.denyReason, disabled: state.disabled },
    onUpdate: ({ value }) => ApprovalCardMessage.UpdatedDenyReason({ value }),
  })
    .attrs({
      type: "text",
      "aria-label": `${state.approval.toolName} の拒否理由`,
      placeholder,
    })
    .class(inputClass, "flex-1 min-w-40");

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
}).make({
  init: () => ({
    denyReason: "",
    questionDrafts: {},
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
        .run(
          RespondToApproval.make({
            threadId: $.props.threadId,
            requestId: $.props.approval.requestId,
            decision,
            message,
            ...(optionId !== undefined ? { optionId } : {}),
          }).pipe(
            Command.match({
              onSuccess: () => ApprovalCardMessage.SucceededApproval(),
              onFailure: (err) => ApprovalCardMessage.FailedApproval({ message: err.message }),
            }),
          ),
        );
    },
    SelectedQuestionOption: ($, { questionIndex, label, multiSelect, checked }) =>
      $.evolve({
        questionDrafts: (prev) =>
          updateQuestionDraft(prev, questionIndex, (cur) =>
            multiSelect
              ? {
                  ...cur,
                  selected: checked
                    ? cur.selected.includes(label)
                      ? cur.selected
                      : [...cur.selected, label]
                    : cur.selected.filter((l) => l !== label),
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
        .run(
          RespondToApproval.make({
            threadId: $.props.threadId,
            requestId: $.props.approval.requestId,
            decision: "allow",
            message: null,
            answers,
          }).pipe(
            Command.match({
              onSuccess: () => ApprovalCardMessage.SucceededApproval(),
              onFailure: (err) => ApprovalCardMessage.FailedApproval({ message: err.message }),
            }),
          ),
        );
    },
    // The card goes once `/events` tells of it. Until then it can't be answered again.
    SucceededApproval: ($) => $.model,
    FailedApproval: ($, { message }) => $.evolve({ resolving: false }).emit(ApprovalCardEvents.Failed({ message })),
  },
  view: (h, model) => {
    const { approval, connected, cwd } = h.props;
    const resolving = model.resolving;
    const state: ApprovalCardState = {
      approval,
      model,
      resolving,
      disabled: resolving || !connected,
    };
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
  const { approval } = state;
  const options = approval.options ?? [];
  const optionsWithDescriptions = options.filter((opt) => opt.description !== undefined && opt.description !== "");
  return h.div.class("border border-ui-2 bg-bg-2 rounded-2xl p-3.5 flex flex-col gap-2.5", arrivingCardClass).children(
    h.header
      .class("flex flex-wrap items-baseline justify-between gap-2")
      .children(
        h.span
          .class("inline-flex items-center gap-2 text-sm font-medium")
          .children(
            h.span.attr("aria-hidden", "true").class("size-1.75 rounded-full bg-ye"),
            `承認が必要です: ${approval.toolName}`,
          ),
        approval.reason !== null && h.span.class("text-xs text-tx-2").children(approval.reason),
      ),
    renderToolInput(h, {
      toolName: approval.toolName,
      inputJson: approval.inputJson,
      cwd,
      parsed,
    }),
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
        DenyReasonInput(h, state, "拒否理由（任意）…"),
        options.length > 0 ? ApprovalOptionButtons(h, state) : AllowDenyButtons(h, state),
      ),
  );
};

/** One button per option the agent offers, with its description as a tooltip. */
const ApprovalOptionButtons = (h: H, state: ApprovalCardState) => {
  const { approval, resolving, disabled } = state;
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
      .children(resolving ? "送信中…" : opt.label);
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

/** Allow and Deny, for an approval that offers no options of its own. */
const AllowDenyButtons = (h: H, state: ApprovalCardState) => {
  const { resolving, disabled } = state;
  return [
    Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({ decision: "allow" }),
    })
      .key("allow")
      .class(buttonClass("primary"))
      .children(resolving ? "送信中…" : "許可"),
    Button(h, {
      props: { disabled },
      onPress: ApprovalCardMessage.ClickedApproval({ decision: "deny" }),
    })
      .key("deny")
      .class(buttonClass("danger"))
      .children(resolving ? "送信中…" : "拒否"),
  ];
};
