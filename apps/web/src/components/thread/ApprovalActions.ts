import type { Language } from "@hiramake/i18n";
import type { PendingApproval } from "@hiramake/protocol";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Input } from "effect/ui/kit";
import { t } from "../../services/AppLanguage";
import { askActionsClass, askInsetClass } from "../kit/AskCard";
import { buttonClass, focusRingClass, smallInputClass } from "../kit/lib/styles";
import { ApprovalCardMessage, type ApprovalCardModel } from "./lib/ApprovalCardModel";

type H = Html.H<ApprovalCardMessage>;

/** What a pending approval's card reads. */
export interface ApprovalCardState {
  readonly approval: PendingApproval;
  readonly model: ApprovalCardModel;
  /** Its controls are disabled: resolving, or offline. */
  readonly disabled: boolean;
  readonly language?: Language | undefined;
}

/** The field of the reason, focused as it opens, and the button that opens it, focused again as it closes. */
export const ReasonField = Html.ref("ReasonField", "input");
export const ReasonButton = Html.ref("ReasonButton", "button");

/** A way to decline, which can be given a reason. */
export interface Decline {
  readonly label: string;
  /** Of the agent's options, the one it is. */
  readonly optionId?: string | undefined;
}

/** What the card says of its reason, which differs for a question. */
interface ReasonWords {
  readonly open: string;
  readonly placeholder: string;
}

/**
 * The card's last line: its answers, or the reason to decline with, once the user wants to give one.
 *
 * ```
 * div
 * ├─ button  opens the reason
 * └─ the declines, then `answers`
 * ```
 */
export const ApprovalActions = (
  h: H,
  state: ApprovalCardState,
  {
    declines,
    answers,
    words,
  }: {
    readonly declines: ReadonlyArray<Decline>;
    readonly answers: View.Input<ApprovalCardMessage>;
    readonly words: ReasonWords;
  },
) => {
  if (state.model.writingReason) return ReasonForm(h, state, declines, words);
  return h.div
    .key("answers")
    .class(askActionsClass, askInsetClass)
    .children(
      declines.length > 0 &&
        Button(h, { props: { disabled: state.disabled }, onPress: ApprovalCardMessage.ClickedWriteReason() })
          .key("reason")
          .ref(ReasonButton)
          .class(
            "mr-auto rounded-lg text-xs text-tx-2 cursor-pointer enabled:hover:text-tx disabled:cursor-not-allowed disabled:opacity-45",
            focusRingClass,
          )
          .children(words.open),
      declines.map((decline) => DeclineButton(h, state, decline)),
      answers,
    );
};

/** `form`: the reason, sent with the decline that the last button, or Enter, is for. */
const ReasonForm = (h: H, state: ApprovalCardState, declines: ReadonlyArray<Decline>, { placeholder }: ReasonWords) => {
  const tr = t(state.language);
  const { model, disabled, approval } = state;
  const usual = declines.at(-1);
  const label = tr("approval.denyReasonLabel", { toolName: approval.toolName });
  return h.form
    .key("reason")
    .attrs({ novalidate: "", "aria-label": label })
    .on("submit", ApprovalCardMessage.ClickedApproval({ decision: "deny", optionId: usual?.optionId }))
    .class(askActionsClass, askInsetClass)
    .children(
      Input(h, {
        props: { value: model.denyReason, disabled },
        onUpdate: ({ value }) => ApprovalCardMessage.UpdatedDenyReason({ value }),
      })
        .ref(ReasonField)
        .attrs({ type: "text", "aria-label": label, placeholder })
        .class("flex-1 min-w-40", smallInputClass),
      Button(h, { props: { disabled }, onPress: ApprovalCardMessage.ClickedCancelReason() })
        .key("cancel")
        .class(buttonClass("quiet", "sm"))
        .children(tr("common.cancel")),
      declines.slice(0, -1).map((decline) => DeclineButton(h, state, decline)),
      usual !== undefined &&
        Button(h, { props: { disabled, type: "submit" } })
          .key("decline")
          .class(buttonClass("secondary", "sm"))
          .children(model.resolving ? tr("approval.sending") : usual.label),
    );
};

/** Declines at once, without a reason. */
export const DeclineButton = (h: H, state: ApprovalCardState, { label, optionId }: Decline) =>
  AnswerButton(h, state, {
    key: `decline:${optionId ?? ""}`,
    label,
    tone: "quiet",
    onPress: ApprovalCardMessage.ClickedApproval({ decision: "deny", optionId }),
  });

/** One answer. Each says so while one is sent. An agent's label can be long, and nothing of it is cut off. */
export const AnswerButton = (
  h: H,
  { model, disabled, language }: ApprovalCardState,
  answer: {
    readonly key: string;
    readonly label: string;
    readonly tone: "primary" | "secondary" | "quiet";
    readonly onPress: ApprovalCardMessage;
    /** Something is missing for it. */
    readonly incomplete?: boolean;
  },
) =>
  Button(h, { props: { disabled: disabled || answer.incomplete === true }, onPress: answer.onPress })
    .key(answer.key)
    .class(buttonClass(answer.tone, "sm"))
    .children(
      h.span
        .class("min-w-0 whitespace-normal wrap-anywhere")
        .children(model.resolving ? t(language)("approval.sending") : answer.label),
    );

/** Allows what offers no options of its own. */
export const AllowButton = (h: H, state: ApprovalCardState) =>
  AnswerButton(h, state, {
    key: "allow",
    label: t(state.language)("approval.allow"),
    tone: "primary",
    onPress: ApprovalCardMessage.ClickedApproval({ decision: "allow" }),
  });
