import { Schema } from "effect"
import type { QuestionItem } from "../../../parsers/ToolCallParser"

export const QuestionAnswerDraft = Schema.Struct({
  selected: Schema.Array(Schema.String),
  useOther: Schema.Boolean,
  otherText: Schema.String,
})
export type QuestionAnswerDraft = typeof QuestionAnswerDraft.Type

/** The radio or checkbox of a question's free-text "Other" answer. */
export const OTHER_OPTION = "__other__"

export const emptyQuestionDraft: QuestionAnswerDraft = {
  selected: [],
  useOther: false,
  otherText: "",
}

/** Resolves UI draft selections into `answers` keyed by question text and reports whether all questions have answers. */
export function buildQuestionAnswers(
  questions: ReadonlyArray<QuestionItem>,
  drafts: Readonly<Record<string, QuestionAnswerDraft>> | undefined,
): { readonly answers: Record<string, string>; readonly allAnswered: boolean } {
  const answers: Record<string, string> = {}
  let allAnswered = questions.length > 0

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!
    const draft = drafts?.[String(i)] ?? emptyQuestionDraft
    let answer = ""
    if (q.multiSelect) {
      const picked = q.options.map((o) => o.label).filter((lbl) => draft.selected.includes(lbl))
      if (draft.useOther) {
        const trimmed = draft.otherText.trim()
        if (trimmed !== "") picked.push(trimmed)
      }
      answer = picked.join(", ")
    } else {
      answer = draft.useOther ? draft.otherText.trim() : (draft.selected[0] ?? "")
    }
    if (answer === "") {
      allAnswered = false
    } else {
      answers[q.question] = answer
    }
  }

  return { answers, allAnswered }
}

export function updateQuestionDraft(
  prevAll: Record<string, Record<string, QuestionAnswerDraft>>,
  requestId: string,
  questionIndex: number,
  updater: (current: QuestionAnswerDraft) => QuestionAnswerDraft,
): Record<string, Record<string, QuestionAnswerDraft>> {
  const prevReq = prevAll[requestId] ?? {}
  const key = String(questionIndex)
  const current = prevReq[key] ?? emptyQuestionDraft
  return {
    ...prevAll,
    [requestId]: {
      ...prevReq,
      [key]: updater(current),
    },
  }
}
