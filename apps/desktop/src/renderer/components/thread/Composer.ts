import { Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import {
  AgentSettings,
  defaultAgentSettings,
  EffortLevel,
  ProviderCatalogEntry,
  ProviderKind,
} from "@ade/protocol"
import { InterruptThread, SendTurn, SetEffort, SetModel } from "../../services/Commands"
import {
  effortLabel,
  parseEffortLevel,
  providerLabel,
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  ThreadStatus,
  visibleModelsForProvider,
} from "../../state/WorkspaceState"
import { selectMenu } from "../kit/SelectMenu"
import { buttonClass, promptInputClass } from "../kit/lib/styles"

const composerModelGroupClass = "flex items-center gap-2 min-w-0"

export const ThreadComposerModel = Schema.Struct({
  draft: Schema.String,
})
export type ThreadComposerModel = typeof ThreadComposerModel.Type

export const ThreadComposerMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedTurn: {},
  SucceededSendTurn: {},
  FailedSendTurn: { message: Schema.String },
  ClickedInterrupt: {},
  SucceededInterrupt: {},
  FailedInterrupt: { message: Schema.String },
  ChangedModel: { model: Schema.String },
  SucceededSetModel: {},
  FailedSetModel: { message: Schema.String },
  ChangedEffort: { effort: Schema.String },
  SucceededSetEffort: {},
  FailedSetEffort: { message: Schema.String },
})
export type ThreadComposerMessage = typeof ThreadComposerMessage.Type

export const ThreadComposerEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
})
export type ThreadComposerEvents = typeof ThreadComposerEvents.Type

type H = HtmlNS.H<ThreadComposerMessage>

interface ComposerViewState {
  readonly props: {
    readonly provider: ProviderKind
    readonly status: ThreadStatus
    readonly model: string | null
    readonly effort: EffortLevel | null
    readonly connected: boolean
    readonly agentSettings?: AgentSettings | undefined
    readonly providerCatalog?: ProviderCatalogEntry | null | undefined
    readonly modelsLoading?: boolean | undefined
  }
  readonly draft: string
  readonly sending: boolean
  readonly interrupting: boolean
  readonly changingModel: boolean
  readonly changingEffort: boolean
}

/**
 * Isolated composer component so typing a draft does not re-render the timeline or approval cards.
 *
 * ```
 * form composer
 * ├─ textarea composer-input  ComposerInput
 * └─ div composer-footer
 *    ├─ ComposerControls  model and effort selects
 *    └─ ComposerActions   Interrupt, Send
 * ```
 */
export const ThreadComposerNoDeps = Html.component({
  name: "ThreadComposer",
  props: Schema.Struct({
    threadId: Schema.String,
    provider: ProviderKind,
    status: ThreadStatus,
    model: Schema.NullOr(Schema.String),
    effort: Schema.NullOr(EffortLevel),
    connected: Schema.Boolean,
    agentSettings: Schema.optional(AgentSettings),
    providerCatalog: Schema.optional(Schema.NullOr(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
  }),
  model: ThreadComposerModel,
  message: ThreadComposerMessage,
  events: ThreadComposerEvents,
}).make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    SubmittedTurn: ($) => {
      const text = $.model.draft.trim()
      if (text === "" || $.props.status !== "idle" || !$.props.connected) {
        return $.model
      }
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        SendTurn.make({ threadId: $.props.threadId, text }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSendTurn(),
            onFailure: (err) => ThreadComposerMessage.FailedSendTurn({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSendTurn: ($) => $.evolve({ draft: "" }),
    FailedSendTurn: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    ClickedInterrupt: ($) => {
      if ($.props.status !== "running" || !$.props.connected) return $.model
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        InterruptThread.make({ threadId: $.props.threadId }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededInterrupt(),
            onFailure: (err) => ThreadComposerMessage.FailedInterrupt({ message: err.message }),
          }),
        ),
      )
    },
    SucceededInterrupt: ($) => $.model,
    FailedInterrupt: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    ChangedModel: ($, { model }) => {
      if (!$.props.connected || $.props.status === "running" || model === "") {
        return $.model
      }
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        SetModel.make({ threadId: $.props.threadId, model }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSetModel(),
            onFailure: (err) => ThreadComposerMessage.FailedSetModel({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSetModel: ($) => $.model,
    FailedSetModel: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    ChangedEffort: ($, { effort }) => {
      if (!$.props.connected || $.props.status === "running") {
        return $.model
      }
      const parsed = parseEffortLevel(effort)
      if (parsed === null || parsed === $.props.effort) {
        return $.model
      }
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        SetEffort.make({ threadId: $.props.threadId, effort: parsed }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSetEffort(),
            onFailure: (err) => ThreadComposerMessage.FailedSetEffort({ message: err.message }),
          }),
        ),
      )
    },
    SucceededSetEffort: ($) => $.model,
    FailedSetEffort: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
  },
  view: (h, model) => {
    const state: ComposerViewState = {
      props: h.props,
      draft: model.draft,
      sending: h.isRunning(SendTurn),
      interrupting: h.isRunning(InterruptThread),
      changingModel: h.isRunning(SetModel),
      changingEffort: h.isRunning(SetEffort),
    }
    return h.form.class("pt-3 px-5 pb-4 border-t border-ui bg-bg flex flex-col gap-2").on("submit", ThreadComposerMessage.SubmittedTurn()).children(
      ComposerInput(h, state),
      h.div.class("flex items-center justify-between flex-wrap gap-2").children(
        ComposerControls(h, state),
        ComposerActions(h, state),
      ),
    )
  },
})

/** The message draft: Enter sends, Shift+Enter breaks the line. */
const ComposerInput = (h: H, { props, draft, sending }: ComposerViewState) =>
  h.textarea
    .attrs({
      "aria-label": "Message",
      rows: "3",
      placeholder: props.status === "running"
        ? "Waiting for current turn to finish…"
        : `Ask ${providerLabel(props.provider)} to inspect, edit, or run commands… (Enter to send, Shift+Enter for newline)`,
    })
    .class(promptInputClass)
    .value(draft)
    .disabled(sending)
    .on("input", ({ value }) => ThreadComposerMessage.UpdatedDraft({ value }))
    .on(
      "keydown",
      ({ key, shift, composing }) =>
        key === "Enter" && !shift && !composing ? ThreadComposerMessage.SubmittedTurn() : undefined,
      { preventDefault: true },
    )

/** `div`: the thread's model and, when it has levels, its effort. */
const ComposerControls = (h: H, state: ComposerViewState) => {
  const { props, changingModel, changingEffort } = state
  const agentSettings = props.agentSettings ?? defaultAgentSettings
  const modelsLoading = props.modelsLoading === true
  const visibleModels = visibleModelsForProvider(props.providerCatalog, agentSettings)
  const modelSelect = resolveThreadModelSelect(props.model, visibleModels, props.providerCatalog)
  const supportedEfforts = supportedEffortsForModel(props.model, props.providerCatalog)
  const effortSelect = resolveEffortSelect(props.effort, supportedEfforts)
  return h.div.class("flex items-center flex-wrap gap-3 min-w-0").children(
    selectMenu(h, {
      key: "model",
      label: "Model",
      fieldClass: composerModelGroupClass,
      labelClass: "text-xs text-tx-2 shrink-0",
      size: "sm",
      value: modelSelect.value,
      options: modelSelect.options.map((opt) => ({ value: opt.id, label: opt.name })),
      disabled: !props.connected ||
        changingModel ||
        changingEffort ||
        props.status === "running" ||
        (modelsLoading && visibleModels.length === 0),
      onPick: (value) => ThreadComposerMessage.ChangedModel({ model: value }),
    }),
    effortSelect.options.length > 0 &&
      selectMenu(h, {
        key: "effort",
        label: "Effort",
        fieldClass: composerModelGroupClass,
        labelClass: "text-xs text-tx-2 shrink-0",
        size: "sm",
        value: effortSelect.value,
        options: [
          ...(effortSelect.value === "" ? [{ value: "", label: "Default" }] : []),
          ...effortSelect.options.map((level) => ({ value: level, label: effortLabel(level) })),
        ],
        disabled: !props.connected ||
          changingEffort ||
          changingModel ||
          props.status === "running" ||
          (modelsLoading && supportedEfforts.length === 0 && props.effort === null),
        onPick: (value) => ThreadComposerMessage.ChangedEffort({ effort: value }),
      }),
  )
}

/** `div`: Interrupt while a turn runs, and Send. */
const ComposerActions = (h: H, { props, draft, sending, interrupting }: ComposerViewState) => {
  const canSend = props.connected && props.status === "idle" && draft.trim() !== "" && !sending
  return h.div.class("flex justify-end gap-2").children(
    props.status === "running" &&
      Button(h, { props: { disabled: !props.connected || interrupting }, onPress: ThreadComposerMessage.ClickedInterrupt() })
        .class(buttonClass("secondary"))
        .children(interrupting ? "Interrupting…" : "Interrupt"),
    Button(h, { props: { type: "submit", disabled: !canSend } })
      .class(buttonClass("primary"))
      .children(sending ? "Sending…" : "Send"),
  )
}
