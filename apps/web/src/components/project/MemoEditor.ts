import type { Html } from "effect/ui/html";
import { Button, Input } from "effect/ui/kit";
import { t } from "../../services/AppLanguage";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { type MemoDraft, ProjectMemosMessage } from "./lib/ProjectMemosModel";
import { textareaClass } from "./lib/styles";
import type { MemoContext } from "./ProjectMemos";

/**
 * The form a memo is written in.
 *
 * ```
 * form
 * ├─ input  the title
 * ├─ textarea  the text, as high as there is room
 * └─ div  the buttons
 * ```
 */
export const MemoEditor = (
  h: Html.H<ProjectMemosMessage>,
  { title, text }: MemoDraft,
  { disabled, language }: MemoContext,
) => {
  const tr = t(language);
  return h.form
    .key("editor")
    .attrs({ novalidate: "", "aria-label": tr("project.memoForm") })
    .on("submit", ProjectMemosMessage.ClickedSave())
    .class("flex-1 min-h-0 flex flex-col gap-2 p-3")
    .children(
      Input(h, { props: { value: title }, onUpdate: ({ value }) => ProjectMemosMessage.UpdatedTitle({ title: value }) })
        .attrs({ "aria-label": tr("project.memoTitle"), placeholder: tr("project.memoTitle") })
        .class("shrink-0", inputClass),
      h.textarea
        .attrs({ "aria-label": tr("project.memoText"), placeholder: tr("project.memoTextPlaceholder") })
        .class("flex-1 min-h-24", textareaClass)
        .value(text)
        .on("input", ({ value }) => ProjectMemosMessage.UpdatedText({ text: value })),
      h.div.class("shrink-0 flex justify-end gap-2").children(
        Button(h, { onPress: ProjectMemosMessage.ClickedCancel() })
          .class(buttonClass("secondary", "xs"))
          .children(tr("common.cancel")),
        Button(h, { props: { disabled: disabled || title.trim() === "", type: "submit" } })
          .class(buttonClass("primary", "xs"))
          .children(tr("project.save")),
      ),
    );
};
