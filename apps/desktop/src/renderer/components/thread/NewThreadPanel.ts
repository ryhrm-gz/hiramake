import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import {
  AgentSettingsMap,
  defaultSettings,
  ProviderCatalogEntry,
  ProviderKind,
} from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { StartThread } from "../../services/Commands"
import { ProviderLogo } from "../icon/ProviderLogo"
import { selectMenu } from "../kit/SelectMenu"
import "./NewThreadPanel.css"
import {
  catalogForProvider,
  effortLabel,
  parseProviderKind,
  providerOptions,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState"

export const NewThreadConfigRowMessage = UiSchema.TaggedEnum({
  ChangedProvider: { provider: ProviderKind },
  ChangedModel: { value: Schema.String },
  ChangedEffort: { value: Schema.String },
})
export type NewThreadConfigRowMessage = typeof NewThreadConfigRowMessage.Type

export const NewThreadConfigRowEvents = UiSchema.TaggedEnum({
  ChangedProvider: { provider: ProviderKind },
  ChangedModel: { value: Schema.String },
  ChangedEffort: { value: Schema.String },
})
export type NewThreadConfigRowEvents = typeof NewThreadConfigRowEvents.Type

export const NewThreadPanelMessage = UiSchema.TaggedEnum({
  UpdatedProvider: { provider: ProviderKind },
  UpdatedModel: { value: Schema.String },
  UpdatedEffort: { value: Schema.String },
  UpdatedDraft: { value: Schema.String },
  DismissedError: {},
  SubmittedNewThread: {},
  SucceededStartThread: { threadId: Schema.String },
  FailedStartThread: { message: Schema.String },
})

export const NewThreadPanelEvents = UiSchema.TaggedEnum({
  Started: { threadId: Schema.String },
})

type H = Html.H<typeof NewThreadPanelMessage.Type>

const NewThreadPanelModel = Schema.Struct({
  provider: ProviderKind,
  model: Schema.String,
  effort: Schema.String,
  effortTouched: Schema.Boolean,
  draft: Schema.String,
  error: Schema.NullOr(Schema.String),
})
type NewThreadPanelModel = typeof NewThreadPanelModel.Type

/**
 * ```
 * section.new-thread-panel
 * ├─ NewThreadHeader
 * ├─ NewThreadHero
 * ├─ NewThreadAlert (while there is an error)
 * └─ NewThreadComposer
 * ```
 */
export const NewThreadPanelNoDeps = Html.component({
  name: "NewThreadPanel",
  props: Schema.Struct({
    /** Folder the thread runs in: a project folder or one of its worktrees. */
    cwd: Schema.String,
    title: Schema.String,
    connected: Schema.Boolean,
    agentsSettings: Schema.optional(AgentSettingsMap),
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
  }),
  model: NewThreadPanelModel,
  message: NewThreadPanelMessage,
  events: NewThreadPanelEvents,
}).make({
  init: () => ({
    provider: "claude" as const,
    model: "",
    effort: "",
    effortTouched: false,
    draft: "",
    error: null,
  }),
  update: {
    UpdatedProvider: ($, { provider }) => $.evolve({ provider, model: "", effort: "", effortTouched: false }),
    UpdatedModel: ($, { value }) => $.evolve({ model: value }),
    UpdatedEffort: ($, { value }) => $.evolve({ effort: value, effortTouched: true }),
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    DismissedError: ($) => $.evolve({ error: null }),
    SubmittedNewThread: ($) => {
      const text = $.model.draft.trim()
      if (text === "" || !$.props.connected) {
        return $.model
      }
      const provider = $.model.provider
      const agentSettings = ($.props.agentsSettings ?? defaultSettings.agents)[provider]
      const catalog = catalogForProvider($.props.providerCatalog, provider)
      const visible = visibleModelsForProvider(catalog, agentSettings)
      const effectiveModel = resolveNewThreadModel($.model.model, visible, catalog, agentSettings.defaultModel)
      const effectiveEffort = resolveNewThreadEffort(
        $.model.effort,
        effectiveModel,
        catalog,
        agentSettings.defaultEffort,
      )
      const explicitEffort =
        effectiveEffort.value !== "" && ($.model.effortTouched || agentSettings.defaultEffort !== null)
          ? effectiveEffort.value
          : null
      return $.evolve({ error: null }).run(
        StartThread.make({
          provider,
          cwd: $.props.cwd,
          model: effectiveModel === "" ? null : effectiveModel,
          effort: explicitEffort,
          initialMessage: text,
        }).pipe(
          Command.match({
            onSuccess: ({ threadId }) => NewThreadPanelMessage.SucceededStartThread({ threadId }),
            onFailure: (err) => NewThreadPanelMessage.FailedStartThread({ message: err.message }),
          }),
        ),
      )
    },
    SucceededStartThread: ($, { threadId }) =>
      $.evolve({ draft: "", error: null }).emit(NewThreadPanelEvents.Started({ threadId })),
    FailedStartThread: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) =>
    h.section.class("new-thread-panel").children(
      NewThreadHeader(h, h.props),
      NewThreadHero(h, h.props.cwd),
      model.error !== null && NewThreadAlert(h, model.error),
      NewThreadComposer(h, {
        model,
        connected: h.props.connected,
        agentsSettings: h.props.agentsSettings ?? defaultSettings.agents,
        providerCatalog: h.props.providerCatalog,
        modelsLoading: h.props.modelsLoading === true,
        starting: h.isRunning(StartThread),
      }),
    ),
})

/** `header.new-thread-header`: the worktree's title and folder. */
const NewThreadHeader = (h: H, props: { readonly title: string; readonly cwd: string }) =>
  h.header.class("new-thread-header").children(
    h.div.class("new-thread-title-group").children(
      h.h2.class("new-thread-title").children(props.title),
      h.div.class("new-thread-subtitle").children(
        h.span(props.cwd),
        h.span("·"),
        h.span("New thread"),
      ),
    ),
  )

/** `div.new-thread-hero`: what this panel does. */
const NewThreadHero = (h: H, cwd: string) =>
  h.div.class("new-thread-hero").children(
    h.h3.class("new-thread-hero-heading").children("Start a new thread"),
    h.p.class("new-thread-hero-path").children(cwd),
    h.p.class("new-thread-hero-hint").children(
      "Choose a provider and send a prompt below to create and start this thread.",
    ),
  )

/** `div.new-thread-panel-alert`: why the thread did not start, dismissable. */
const NewThreadAlert = (h: H, error: string) =>
  h.div.attr("role", "alert").class("new-thread-panel-alert").children(
    h.span(error),
    Button(h, { onPress: NewThreadPanelMessage.DismissedError() })
      .class("new-thread-btn-close")
      .attr("aria-label", "Dismiss error")
      .children("×"),
  )

interface NewThreadComposerState {
  readonly model: NewThreadPanelModel
  readonly connected: boolean
  readonly agentsSettings: AgentSettingsMap
  readonly providerCatalog: ReadonlyArray<ProviderCatalogEntry> | undefined
  readonly modelsLoading: boolean
  /** The thread is being started. */
  readonly starting: boolean
}

/**
 * ```
 * form.new-thread-composer
 * ├─ NewThreadConfigRow  provider, model, effort
 * ├─ textarea            the first message
 * └─ div.new-thread-composer-actions  Send
 * ```
 */
const NewThreadComposer = (h: H, state: NewThreadComposerState) => {
  const { model, starting } = state
  const canSend = state.connected && model.draft.trim() !== "" && !starting
  return h.form.class("new-thread-composer").on("submit", NewThreadPanelMessage.SubmittedNewThread()).children(
    NewThreadConfigRow(h, {
      props: {
        provider: model.provider,
        model: model.model,
        effort: model.effort,
        starting,
        agentsSettings: state.agentsSettings,
        ...(state.providerCatalog !== undefined ? { providerCatalog: state.providerCatalog } : {}),
        modelsLoading: state.modelsLoading,
      },
      onEmit: {
        ChangedProvider: ({ provider }) => NewThreadPanelMessage.UpdatedProvider({ provider }),
        ChangedModel: ({ value }) => NewThreadPanelMessage.UpdatedModel({ value }),
        ChangedEffort: ({ value }) => NewThreadPanelMessage.UpdatedEffort({ value }),
      },
    }),
    h.textarea
      .attrs({
        "aria-label": "Message",
        rows: "3",
        placeholder: "Describe what you want to work on… (Enter to send, Shift+Enter for newline)",
      })
      .class("input", "new-thread-composer-input")
      .value(model.draft)
      .disabled(starting)
      .on("input", ({ value }) => NewThreadPanelMessage.UpdatedDraft({ value }))
      .on(
        "keydown",
        ({ key, shift, composing }) =>
          key === "Enter" && !shift && !composing ? NewThreadPanelMessage.SubmittedNewThread() : undefined,
        { preventDefault: true },
      ),
    h.div.class("new-thread-composer-actions").children(
      Button(h, { props: { type: "submit", disabled: !canSend } })
        .class("btn", "btn-primary")
        .children(starting ? "Starting…" : "Send"),
    ),
  )
}

/**
 * Isolated provider/model/effort controls so typing a prompt draft does not
 * re-render the three select menus.
 *
 * `div.new-thread-config-row`: the provider, its model, and (when the model has levels) the effort.
 */
export const NewThreadConfigRow = Html.component({
  name: "NewThreadConfigRow",
  props: Schema.Struct({
    provider: ProviderKind,
    model: Schema.String,
    effort: Schema.String,
    starting: Schema.Boolean,
    agentsSettings: AgentSettingsMap,
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.Boolean,
  }),
  model: Schema.Null,
  message: NewThreadConfigRowMessage,
  events: NewThreadConfigRowEvents,
}).make({
  init: () => null,
  update: {
    ChangedProvider: ($, { provider }) => $.emit(NewThreadConfigRowEvents.ChangedProvider({ provider })),
    ChangedModel: ($, { value }) => $.emit(NewThreadConfigRowEvents.ChangedModel({ value })),
    ChangedEffort: ($, { value }) => $.emit(NewThreadConfigRowEvents.ChangedEffort({ value })),
  },
  view: (h) => {
    const { provider, model, effort, starting, modelsLoading } = h.props
    const agentSettings = h.props.agentsSettings[provider]
    const catalog = catalogForProvider(h.props.providerCatalog, provider)
    const visibleModels = visibleModelsForProvider(catalog, agentSettings)
    const selectedModel = resolveNewThreadModel(model, visibleModels, catalog, agentSettings.defaultModel)
    const effortSelect = resolveNewThreadEffort(effort, selectedModel, catalog, agentSettings.defaultEffort)
    return h.div.class("new-thread-config-row").children(
      selectMenu(h, {
        key: "provider",
        label: "Provider",
        fieldClass: "new-thread-config-field",
        labelClass: "new-thread-field-label",
        value: provider,
        options: providerOptions,
        optionIcon: (value) => ProviderLogo(h, parseProviderKind(value), { size: "14px" }),
        disabled: starting,
        onPick: (value) => NewThreadConfigRowMessage.ChangedProvider({ provider: parseProviderKind(value) }),
      }),
      selectMenu(h, {
        key: "model",
        label: "Model",
        fieldClass: "new-thread-config-field",
        labelClass: "new-thread-field-label",
        value: selectedModel,
        options: visibleModels.length === 0
          ? [{ value: "", label: modelsLoading ? "Loading models…" : "Default" }]
          : visibleModels.map((opt) => ({ value: opt.id, label: opt.name })),
        disabled: starting || (modelsLoading && visibleModels.length === 0),
        onPick: (value) => NewThreadConfigRowMessage.ChangedModel({ value }),
      }),
      effortSelect.options.length > 0 &&
        selectMenu(h, {
          key: "effort",
          label: "Effort",
          fieldClass: "new-thread-config-field",
          labelClass: "new-thread-field-label",
          value: effortSelect.value,
          options: [
            ...(agentSettings.defaultEffort === null && catalog?.defaultEffort == null
              ? [{ value: "", label: "Default" }]
              : []),
            ...effortSelect.options.map((level) => ({ value: level, label: effortLabel(level) })),
          ],
          disabled: starting,
          onPick: (value) => NewThreadConfigRowMessage.ChangedEffort({ value }),
        }),
    )
  },
})

export const NewThreadPanel = NewThreadPanelNoDeps.pipe(
  Component.provide(StartThread.layer.pipe(Layer.provide(AdeClient.layer))),
)
