import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import { ListNavigation } from "effect/ui/kit";
import { type FileEntry, ProviderKind, type ProviderSkill } from "@hiramake/protocol";
import { type CommandError, failureMessage } from "../../services/Commands";
import { SendKey, sendsMessage } from "../../state/Preferences";
import { ProviderSkills, WorktreeFiles } from "../../services/PromptQueries";
import { menuId, optionId, PromptMenu, type PromptMenuState } from "./PromptMenu";
import { EditPrompt, PromptEditorEvent, type PromptPick } from "./lib/PromptEditor";
import { PromptInputEvents, PromptInputMessage, PromptInputModel } from "./lib/PromptInputModel";
import { completeTrigger, findTrigger, matchSkills, type PromptSuggestion, suggestionText } from "./lib/promptTrigger";
import { promptInputClass } from "./lib/styles";

type H = Html.H<PromptInputMessage>;

const PromptInputProps = Schema.Struct({
  value: Schema.String,
  /** The folder whose files and skills are offered. */
  cwd: Schema.String,
  provider: ProviderKind,
  sendKey: SendKey,
  placeholder: Schema.String,
  disabled: Schema.Boolean,
  /** `reply` follows up in a thread, with its menu above; `start` starts one, with its menu below. */
  variant: Schema.Literals(["reply", "start"]),
  /** The id of the element the menu lines up with: the composer card. The text box when left out. */
  anchorId: Schema.optional(Schema.String),
});
type PromptInputProps = typeof PromptInputProps.Type;

/**
 * A message's text box. Typing `@` offers the folder's files and folders, and `/` at the start of the
 * message the agent's skills. Files and skills are drawn as chips, and stand in the text as `@path` and
 * `/name`. The text stays the caller's: it passes `value` and stores what `Updated` reports.
 *
 * ```
 * div prompt
 * ├─ div  PromptTextBox
 * └─ PromptMenu (while a trigger is typed)
 * ```
 */
export const PromptInput = Html.component({
  name: "PromptInput",
  props: PromptInputProps,
  model: PromptInputModel,
  message: PromptInputMessage,
  events: PromptInputEvents,
  queries: {
    files: {
      query: WorktreeFiles,
      args: ({ props, model }) =>
        model.trigger?.kind === "file" ? { path: props.cwd, query: model.trigger.query } : undefined,
    },
    skills: {
      query: ProviderSkills,
      args: ({ props, model }) =>
        model.trigger?.kind === "skill" ? { provider: props.provider, cwd: props.cwd } : undefined,
      // Another agent's skills would mislead while this one's load.
      dropPrevious: true,
    },
  },
}).make({
  init: () => ({ trigger: null, highlighted: 0, dismissedAt: null, detailHidden: false, pick: null }),
  update: {
    UpdatedText: ($, { value, caret }) => {
      const trigger = findTrigger(value, caret ?? { at: value.length, typedFrom: 0 });
      const dismissed = trigger !== null && trigger.start === $.model.dismissedAt;
      return $.evolve({
        trigger: dismissed ? null : trigger,
        dismissedAt: dismissed ? $.model.dismissedAt : null,
        highlighted: 0,
        detailHidden: false,
      }).emit(PromptInputEvents.Updated({ value }));
    },
    // Moving the caret out of the trigger closes the menu; moving it into one doesn't open it.
    MovedCaret: ($, { caret }) => {
      const open = $.model.trigger;
      if (open === null || caret?.at === open.end) return $.model;
      const trigger = caret === null ? null : findTrigger($.props.value, caret);
      return $.evolve({ trigger: trigger?.start === open.start ? trigger : null, highlighted: 0 });
    },
    HighlightedSuggestion: ($, { index }) =>
      index === $.model.highlighted ? $.model : $.evolve({ highlighted: index, detailHidden: false }),
    PickedSuggestion: ($, { text }) => {
      if ($.model.trigger === null) return $.model;
      const completed = completeTrigger($.props.value, $.model.trigger, text);
      const pick = { id: ($.model.pick?.id ?? 0) + 1, text, ...completed };
      return $.evolve({ trigger: null, pick }).emit(PromptInputEvents.Updated({ value: completed.value }));
    },
    DismissedMenu: ($) => $.evolve({ trigger: null, dismissedAt: $.model.trigger?.start ?? null }),
    BlurredInput: ($) => ($.model.trigger === null ? $.model : $.evolve({ trigger: null })),
    PlacedDetail: ($, { hidden }) => $.evolve({ detailHidden: hidden }),
    PressedSendKey: ($) => $.evolve({ trigger: null }).emit(PromptInputEvents.Submitted()),
  },
  view: (h, model) => {
    const textBoxId = h.id("text-box");
    const menu = menuState(h.props, model, h.queries, h.props.anchorId ?? textBoxId);
    return h.div
      .id(textBoxId)
      .class("flex flex-col")
      .children(PromptTextBox(h, h.props, model.pick, menu), menu !== null && PromptMenu(h, menu));
  },
});

/** What the menu shows, or null while nothing is being completed. */
const menuState = (
  props: PromptInputProps,
  model: PromptInputModel,
  queries: {
    readonly files: AsyncResult.AsyncResult<ReadonlyArray<FileEntry>, CommandError>;
    readonly skills: AsyncResult.AsyncResult<ReadonlyArray<ProviderSkill>, CommandError>;
  },
  anchorId: string,
): PromptMenuState | null => {
  const { trigger } = model;
  if (trigger === null) return null;
  const found: AsyncResult.AsyncResult<ReadonlyArray<PromptSuggestion>, CommandError> = trigger.kind === "file"
    ? AsyncResult.map(queries.files, (entries) => entries.map((entry) => ({ _tag: "File", entry })))
    : AsyncResult.map(queries.skills, (skills) =>
        matchSkills(skills, trigger.query).map((skill) => ({ _tag: "Skill", skill })),
      );
  const suggestions = AsyncResult.isSuccess(found) ? found.value : [];
  return {
    kind: trigger.kind,
    typed: `${trigger.kind === "file" ? "@" : "/"}${trigger.query}`,
    suggestions,
    highlighted: Math.min(model.highlighted, suggestions.length - 1),
    notice: AsyncResult.match(found, {
      onInitial: () => "読み込み中…",
      onFailure: ({ cause }) => failureMessage(cause),
      onSuccess: ({ value }) =>
        value.length > 0
          ? null
          : trigger.kind === "file"
            ? "一致するファイルやフォルダはありません"
            : "一致するスキルはありません",
    }),
    detailHidden: model.detailHidden,
    side: props.variant === "reply" ? "top" : "bottom",
    anchorId,
  };
};

/** `div`: the message. While the menu is open, its keys move through it and pick from it first. */
const PromptTextBox = (
  h: H,
  { value, provider, sendKey, placeholder, disabled, variant }: PromptInputProps,
  pick: PromptPick | null,
  menu: PromptMenuState | null,
) =>
  h.div
    .attrs({
      role: "textbox",
      contenteditable: disabled ? "false" : "plaintext-only",
      "aria-label": "メッセージ",
      "aria-multiline": "true",
      "aria-placeholder": placeholder,
      "aria-disabled": disabled ? "true" : undefined,
      "aria-autocomplete": "list",
      "aria-haspopup": "listbox",
      "aria-controls": menu === null ? undefined : menuId(h),
      "aria-activedescendant": menu === null || menu.highlighted < 0 ? undefined : optionId(h, menu.highlighted),
    })
    .class(promptInputClass(variant))
    .onMount(
      EditPrompt({ value, pick, provider }).pipe(
        Mount.map(
          PromptEditorEvent.match({
            Edited: (edit) => PromptInputMessage.UpdatedText({ value: edit.value, caret: edit.caret }),
            MovedCaret: ({ caret }) => PromptInputMessage.MovedCaret({ caret }),
          }),
        ),
      ),
    )
    .on("blur", PromptInputMessage.BlurredInput())
    .on(
      "keydown",
      (press) =>
        (menu === null ? undefined : menuKey(menu, press)) ??
        (sendsMessage(sendKey, press) ? PromptInputMessage.PressedSendKey() : undefined),
      { preventDefault: true },
    );

/** What a key does in the open menu, or undefined for one that stays the text box's. */
const menuKey = (menu: PromptMenuState, press: Html.KeyPayload): PromptInputMessage | undefined => {
  if (press.composing || press.alt || press.ctrl || press.meta || press.shift) return undefined;
  if (press.key === "Escape") return PromptInputMessage.DismissedMenu();
  // A name typed in full needs no picking.
  if (press.key === " ") {
    const named = menu.suggestions.some((suggestion) => suggestionText(suggestion) === menu.typed);
    return named ? PromptInputMessage.PickedSuggestion({ text: menu.typed }) : undefined;
  }
  const suggestion = menu.suggestions[menu.highlighted];
  if (suggestion === undefined) return undefined;
  const last = menu.suggestions.length - 1;
  switch (press.key) {
    case "ArrowDown":
      return PromptInputMessage.HighlightedSuggestion({ index: ListNavigation.step(menu.highlighted, last, 1) });
    case "ArrowUp":
      return PromptInputMessage.HighlightedSuggestion({ index: ListNavigation.step(menu.highlighted, last, -1) });
    case "Enter":
    case "Tab":
      return PromptInputMessage.PickedSuggestion({ text: suggestionText(suggestion) });
    default:
      return undefined;
  }
};

export const promptQueriesLayer = Layer.mergeAll(WorktreeFiles.layer, ProviderSkills.layer);
