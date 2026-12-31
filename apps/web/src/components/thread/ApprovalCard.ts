import { Schema, Stream } from "effect";
import { Command, Subscription } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html, HtmlCommand } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type ApprovalOption, type ApprovalOptionKind, PendingApproval } from "@hiramake/protocol";
import { type ParsedToolInput, parseToolInput } from "../../parsers/ToolCallParser";
import { AppLocale, t } from "../../services/AppLanguage";
import { highlightUpdates } from "../../services/CodeHighlight";
import { RespondToApproval } from "../../services/Commands";
import bracesSvg from "@hiramake/design/icons/braces.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { askCardClass, AskHeader, askInsetClass, askNoteClass } from "../kit/AskCard";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import {
  AllowButton,
  AnswerButton,
  ApprovalActions,
  type ApprovalCardState,
  ReasonButton,
  ReasonField,
} from "./ApprovalActions";
import { ApprovalCardEvents, ApprovalCardMessage, ApprovalCardModel } from "./lib/ApprovalCardModel";
import { approvalTitle } from "./lib/approvalTitle";
import { updateQuestionDraft } from "./lib/questionDrafts";
import { ElicitationCard } from "./ElicitationCard";
import { QuestionCard } from "./QuestionCard";
import { AskedRawInput, AskedToolInput, hasHighlightedToolInput } from "./ToolCallView";

const RawIcon = defineIcon(bracesSvg, { size: 14 });

type H = HtmlNS.H<ApprovalCardMessage>;

const focusReason = Command.asNoop(HtmlCommand.Focus.make({ ref: ReasonField }));
const focusReasonButton = Command.asNoop(HtmlCommand.Focus.make({ ref: ReasonButton }));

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
    writingReason: false,
    showsRaw: false,
    questionDrafts: {},
    elicitationDrafts: {},
    resolving: false,
    highlighted: 0,
  }),
  subscriptions: ({ props: { approval } }) => [
    approval.elicitation === undefined &&
      hasHighlightedToolInput(parseToolInput(approval.toolName, approval.inputJson)) &&
      Subscription.make(
        "highlights",
        highlightUpdates().pipe(Stream.map((highlighted) => ApprovalCardMessage.Highlighted({ highlighted }))),
      ),
  ],
  update: {
    ClickedWriteReason: ($) => $.evolve({ writingReason: true }).run(focusReason),
    UpdatedDenyReason: ($, { value }) => $.evolve({ denyReason: value }),
    // What was written would otherwise go along with a decline without a reason.
    ClickedCancelReason: ($) => $.evolve({ writingReason: false, denyReason: "" }).run(focusReasonButton),
    ToggledRaw: ($) => $.evolve({ showsRaw: (shown) => !shown }),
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
    Highlighted: ($, { highlighted }) => $.evolve({ highlighted }),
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
 * ├─ AskHeader  what is to be done, RawToggle
 * ├─ AskedToolInput
 * ├─ p  the agent's reason
 * ├─ AskedRawInput (once it is asked for)
 * ├─ OptionHints
 * └─ ApprovalActions
 * ```
 */
const ToolApprovalCard = (h: H, state: ApprovalCardState, parsed: ParsedToolInput, cwd: string) => {
  const { approval, model, language } = state;
  const tr = t(language);
  const options = approval.options ?? [];
  const hasOptions = options.length > 0;
  return h.div.class("group/card", askCardClass).children(
    AskHeader(h, {
      title: approvalTitle(approval.toolName, parsed, language),
      waits: true,
      end: parsed._tag !== "Raw" && RawToggle(h, state),
    }),
    AskedToolInput(h, { parsed, cwd, language }),
    approval.reason !== null && h.p.class(askInsetClass, askNoteClass).children(approval.reason),
    model.showsRaw && AskedRawInput(h, approval.inputJson),
    OptionHints(h, options),
    ApprovalActions(h, state, {
      declines: hasOptions
        ? optionsOf(options, ["reject_always", "reject_once"]).map(({ id, label }) => ({ label, optionId: id }))
        : [{ label: tr("approval.deny") }],
      answers: hasOptions
        ? optionsOf(options, ["allow_always", "allow_once"]).map((option) => AllowOption(h, state, option))
        : AllowButton(h, state),
      words: { open: tr("approval.withReason"), placeholder: tr("approval.denyReasonPlaceholder") },
    }),
  );
};

/** The agent's options of some kinds, in the order of these. */
const optionsOf = (options: ReadonlyArray<ApprovalOption>, kinds: ReadonlyArray<ApprovalOptionKind>) =>
  kinds.flatMap((kind) => options.filter((option) => option.kind === kind));

const AllowOption = (h: H, state: ApprovalCardState, { id, label, kind }: ApprovalOption) =>
  AnswerButton(h, state, {
    key: `allow:${id}`,
    label,
    tone: kind === "allow_once" ? "primary" : "secondary",
    onPress: ApprovalCardMessage.ClickedApproval({ decision: "allow", optionId: id }),
  });

/** `div`: how far the options go that say so, such as which commands are always allowed from now on. */
const OptionHints = (h: H, options: ReadonlyArray<ApprovalOption>) => {
  const described = options.filter(({ description }) => description !== undefined && description !== "");
  return (
    described.length > 0 &&
    h.div
      .attr("data-testid", "approval-option-hints")
      .class("flex flex-col", askInsetClass, askNoteClass)
      .children(described.map(({ id, label, description }) => h.span.key(id).children(`${label}: ${description}`)))
  );
};

/** `span`: the button that shows the JSON of the tool's input, while the pointer or the keyboard is on the card. */
const RawToggle = (h: H, { model }: ApprovalCardState) =>
  h.span
    .class(
      "ml-auto shrink-0 -my-1 inline-flex pointer-fine:opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/card:opacity-100 has-focus-visible:opacity-100 has-aria-expanded:opacity-100",
    )
    .children(
      withTip(h, {
        key: "raw",
        label: "Raw JSON",
        side: "top",
        trigger: Button(h, { onPress: ApprovalCardMessage.ToggledRaw() })
          .attrs({ "aria-label": "Raw JSON", "aria-expanded": model.showsRaw ? "true" : "false" })
          .class(iconButtonClass({ active: model.showsRaw }))
          .children(RawIcon(h)),
      }),
    );
