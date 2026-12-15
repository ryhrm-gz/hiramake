import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { AgentSettings, ProviderCatalogEntry } from "@ade/protocol"
import {
  effortLabel,
  providerLabel,
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  type ThreadState,
  visibleModelsForProvider,
} from "../../state/WorkspaceState"
import { selectMenu } from "../kit/SelectMenu"
import { ThreadPanelMessage } from "./lib/ThreadPanelModel"
import "./Composer.css"

type H = Html.H<ThreadPanelMessage>

export interface ComposerState {
  readonly thread: ThreadState
  readonly draft: string
  readonly connected: boolean
  readonly agentSettings: AgentSettings
  readonly providerCatalog: ProviderCatalogEntry | null | undefined
  readonly modelsLoading: boolean
  readonly sending: boolean
  readonly interrupting: boolean
  readonly changingModel: boolean
  readonly changingEffort: boolean
}

/**
 * ```
 * form.thread-composer
 * ├─ textarea.thread-composer-input  ComposerInput
 * └─ div.thread-composer-footer
 *    ├─ ComposerControls  model and effort selects
 *    └─ ComposerActions   Interrupt, Send
 * ```
 */
export const Composer = (h: H, state: ComposerState) =>
  h.form.class("thread-composer").on("submit", ThreadPanelMessage.SubmittedTurn()).children(
    ComposerInput(h, state),
    h.div.class("thread-composer-footer").children(
      ComposerControls(h, state),
      ComposerActions(h, state),
    ),
  )

/** The message draft: Enter sends, Shift+Enter breaks the line. */
const ComposerInput = (h: H, { thread, draft, sending }: ComposerState) =>
  h.textarea
    .attrs({
      "aria-label": "Message",
      rows: "3",
      placeholder: thread.status === "running"
        ? "Waiting for current turn to finish…"
        : `Ask ${providerLabel(thread.provider)} to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)`,
    })
    .class("input", "thread-composer-input")
    .value(draft)
    .disabled(sending)
    .on("input", ({ value }) => ThreadPanelMessage.UpdatedDraft({ value }))
    .on(
      "keydown",
      ({ key, shift, composing }) =>
        key === "Enter" && !shift && !composing ? ThreadPanelMessage.SubmittedTurn() : undefined,
      { preventDefault: true },
    )

/** `div.thread-composer-controls`: the thread's model and, when it has levels, its effort. */
const ComposerControls = (h: H, state: ComposerState) => {
  const { thread, providerCatalog, connected, changingModel, changingEffort } = state
  const visibleModels = visibleModelsForProvider(providerCatalog, state.agentSettings)
  const modelSelect = resolveThreadModelSelect(thread.model, visibleModels, providerCatalog)
  const supportedEfforts = supportedEffortsForModel(thread.model, providerCatalog)
  const effortSelect = resolveEffortSelect(thread.effort, supportedEfforts)
  return h.div.class("thread-composer-controls").children(
    selectMenu(h, {
      key: "model",
      label: "Model",
      fieldClass: "thread-composer-model-group",
      labelClass: "thread-composer-model-label",
      triggerClass: "thread-composer-model-select",
      value: modelSelect.value,
      options: modelSelect.options.map((opt) => ({ value: opt.id, label: opt.name })),
      disabled: !connected ||
        changingModel ||
        changingEffort ||
        thread.status === "running" ||
        (state.modelsLoading && visibleModels.length === 0),
      onPick: (value) => ThreadPanelMessage.ChangedModel({ model: value }),
    }),
    effortSelect.options.length > 0 &&
      selectMenu(h, {
        key: "effort",
        label: "Effort",
        fieldClass: "thread-composer-model-group",
        labelClass: "thread-composer-model-label",
        triggerClass: "thread-composer-model-select",
        value: effortSelect.value,
        options: [
          ...(effortSelect.value === "" ? [{ value: "", label: "Default" }] : []),
          ...effortSelect.options.map((level) => ({ value: level, label: effortLabel(level) })),
        ],
        disabled: !connected ||
          changingEffort ||
          changingModel ||
          thread.status === "running" ||
          (state.modelsLoading && supportedEfforts.length === 0 && thread.effort === null),
        onPick: (value) => ThreadPanelMessage.ChangedEffort({ effort: value }),
      }),
  )
}

/** `div.thread-composer-actions`: Interrupt while a turn runs, and Send. */
const ComposerActions = (h: H, { thread, draft, connected, sending, interrupting }: ComposerState) => {
  const canSend = connected && thread.status === "idle" && draft.trim() !== "" && !sending
  return h.div.class("thread-composer-actions").children(
    thread.status === "running" &&
      Button(h, { props: { disabled: !connected || interrupting }, onPress: ThreadPanelMessage.ClickedInterrupt() })
        .class("btn", "btn-secondary")
        .children(interrupting ? "Interrupting…" : "Interrupt"),
    Button(h, { props: { type: "submit", disabled: !canSend } })
      .class("btn", "btn-primary")
      .children(sending ? "Sending…" : "Send"),
  )
}
