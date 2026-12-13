import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  AgentSettingsMap,
  defaultSettings,
  ProviderCatalogEntry,
  ProviderKind,
} from "@ade/protocol"
import { AdeClient } from "../../services/AdeClient"
import { StartThread } from "../../services/Commands"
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
  model: Schema.Struct({
    provider: ProviderKind,
    model: Schema.String,
    effort: Schema.String,
    effortTouched: Schema.Boolean,
    draft: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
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
  view: (h, model) => {
    const { cwd, title, connected, agentsSettings, providerCatalog, modelsLoading } = h.props
    const starting = h.isRunning(StartThread)
    const canSend = connected && model.draft.trim() !== "" && !starting
    const agentSettings = (agentsSettings ?? defaultSettings.agents)[model.provider]
    const catalog = catalogForProvider(providerCatalog, model.provider)
    const visibleModels = visibleModelsForProvider(catalog, agentSettings)
    const selectedModel = resolveNewThreadModel(model.model, visibleModels, catalog, agentSettings.defaultModel)
    const effortSelect = resolveNewThreadEffort(model.effort, selectedModel, catalog, agentSettings.defaultEffort)

    return h.section.class("new-thread-panel").children(
      h.header.class("new-thread-header").children(
        h.div.class("new-thread-title-group").children(
          h.h2.class("new-thread-title").children(title),
          h.div.class("new-thread-subtitle").children(
            h.span(cwd),
            h.span("·"),
            h.span("New thread"),
          ),
        ),
      ),
      h.div.class("new-thread-hero").children(
        h.h3.class("new-thread-hero-heading").children("Start a new thread"),
        h.p.class("new-thread-hero-path").children(cwd),
        h.p.class("new-thread-hero-hint").children(
          "Choose a provider and send a prompt below to create and start this thread.",
        ),
      ),
      model.error !== null &&
        h.div.attr("role", "alert").class("new-thread-panel-alert").children(
          h.span(model.error),
          h.button
            .attr("type", "button")
            .class("new-thread-btn-close")
            .attr("aria-label", "Dismiss error")
            .on("click", NewThreadPanelMessage.DismissedError())
            .children("×"),
        ),
      h.form.class("new-thread-composer").on("submit", NewThreadPanelMessage.SubmittedNewThread()).children(
        h.div.class("new-thread-config-row").children(
          h.div.class("new-thread-config-field").children(
            h.label.attr("for", "new-thread-provider").class("new-thread-field-label").children("Provider"),
            h.select
              .attr("id", "new-thread-provider")
              .class("select")
              .value(model.provider)
              .disabled(starting)
              .on("change", ({ value }) =>
                NewThreadPanelMessage.UpdatedProvider({ provider: parseProviderKind(value) })
              )
              .children(
                providerOptions.map((opt) =>
                  h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                ),
              ),
          ),
          h.div.class("new-thread-config-field").children(
            h.label.attr("for", "new-thread-model").class("new-thread-field-label").children("Model"),
            h.select
              .attr("id", "new-thread-model")
              .class("select")
              .value(selectedModel)
              .disabled(starting || (modelsLoading === true && visibleModels.length === 0))
              .on("change", ({ value }) => NewThreadPanelMessage.UpdatedModel({ value }))
              .children(
                visibleModels.length === 0
                  ? h.option.key("__default__").attr("value", "").children(
                    modelsLoading === true ? "Loading models…" : "Default",
                  )
                  : visibleModels.map((opt) =>
                    h.option.key(opt.id).attr("value", opt.id).children(opt.name)
                  ),
              ),
          ),
          effortSelect.options.length > 0 &&
            h.div.class("new-thread-config-field").children(
              h.label.attr("for", "new-thread-effort").class("new-thread-field-label").children("Effort"),
              h.select
                .attr("id", "new-thread-effort")
                .class("select")
                .value(effortSelect.value)
                .disabled(starting)
                .on("change", ({ value }) => NewThreadPanelMessage.UpdatedEffort({ value }))
                .children(
                  agentSettings.defaultEffort === null && catalog?.defaultEffort == null &&
                    h.option.key("__default__").attr("value", "").children("Default"),
                  effortSelect.options.map((level) =>
                    h.option.key(level).attr("value", level).children(effortLabel(level))
                  ),
                ),
            ),
        ),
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
          h.button
            .attr("type", "submit")
            .class("btn", "btn-primary")
            .disabled(!canSend)
            .children(starting ? "Starting…" : "Send"),
        ),
      ),
    )
  },
})

export const NewThreadPanel = NewThreadPanelNoDeps.pipe(
  Component.provide(StartThread.layer.pipe(Layer.provide(AdeClient.layer))),
)
