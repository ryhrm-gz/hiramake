import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  AgentSettingsMap,
  defaultSettings,
  ProviderCatalogEntry,
  ProviderKind,
} from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { StartThread } from "./Commands"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"
import {
  catalogForProvider,
  effortLabel,
  parseProviderKind,
  providerOptions,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  visibleModelsForProvider,
} from "./WorkspaceState"

const styles = stylex.create({
  panel: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingBlock: 12,
    paddingInline: 20,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
    backgroundColor: colors.bgSidebar,
  },
  titleGroup: {
    minWidth: 0,
  },
  title: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
  },
  subtitle: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: colors.textSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  hero: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    textAlign: "center",
    color: colors.textSecondary,
  },
  heroHeading: {
    marginTop: 0,
    marginInline: 0,
    marginBottom: 8,
    fontSize: 18,
    color: colors.textPrimary,
  },
  heroPath: {
    marginTop: 0,
    marginInline: 0,
    marginBottom: 8,
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.textSecondary,
    overflowWrap: "anywhere",
    maxWidth: 520,
  },
  heroHint: {
    margin: 0,
    maxWidth: 420,
    fontSize: 13,
    color: colors.textMuted,
  },
  panelAlert: {
    marginTop: 0,
    marginInline: 20,
    marginBottom: 8,
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: 6,
    backgroundColor: colors.dangerBgSoft,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  btnClose: {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    color: "inherit",
    fontSize: 16,
    lineHeight: 1,
    cursor: "pointer",
    paddingBlock: 0,
    paddingInline: 4,
  },
  composer: {
    paddingTop: 12,
    paddingInline: 20,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    backgroundColor: colors.bgSidebar,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  configRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: 10,
  },
  configField: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    flex: 1,
    minWidth: 150,
  },
  fieldLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  composerInput: {
    resize: "vertical",
    minHeight: 68,
    maxHeight: 220,
    lineHeight: 1.45,
  },
  composerActions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
  },
})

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

    return h.section.attrs(stylex.attrs(styles.panel)).children(
      h.header.attrs(stylex.attrs(styles.header)).children(
        h.div.attrs(stylex.attrs(styles.titleGroup)).children(
          h.h2.attrs(stylex.attrs(styles.title)).children(title),
          h.div.attrs(stylex.attrs(styles.subtitle)).children(
            h.span(cwd),
            h.span("·"),
            h.span("New thread"),
          ),
        ),
      ),
      h.div.attrs(stylex.attrs(styles.hero)).children(
        h.h3.attrs(stylex.attrs(styles.heroHeading)).children("Start a new thread"),
        h.p.attrs(stylex.attrs(styles.heroPath)).children(cwd),
        h.p.attrs(stylex.attrs(styles.heroHint)).children(
          "Choose a provider and send a prompt below to create and start this thread.",
        ),
      ),
      model.error !== null &&
        h.div.attr("role", "alert").attrs(stylex.attrs(styles.panelAlert)).children(
          h.span(model.error),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(styles.btnClose))
            .attr("aria-label", "Dismiss error")
            .on("click", NewThreadPanelMessage.DismissedError())
            .children("×"),
        ),
      h.form.attrs(stylex.attrs(styles.composer)).on("submit", NewThreadPanelMessage.SubmittedNewThread()).children(
        h.div.attrs(stylex.attrs(styles.configRow)).children(
          h.div.attrs(stylex.attrs(styles.configField)).children(
            h.label.attr("for", "new-thread-provider").attrs(stylex.attrs(styles.fieldLabel)).children("Provider"),
            h.select
              .attr("id", "new-thread-provider")
              .attrs(stylex.attrs(sharedStyles.select))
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
          h.div.attrs(stylex.attrs(styles.configField)).children(
            h.label.attr("for", "new-thread-model").attrs(stylex.attrs(styles.fieldLabel)).children("Model"),
            h.select
              .attr("id", "new-thread-model")
              .attrs(stylex.attrs(sharedStyles.select))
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
            h.div.attrs(stylex.attrs(styles.configField)).children(
              h.label.attr("for", "new-thread-effort").attrs(stylex.attrs(styles.fieldLabel)).children("Effort"),
              h.select
                .attr("id", "new-thread-effort")
                .attrs(stylex.attrs(sharedStyles.select))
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
          .attrs(stylex.attrs(sharedStyles.input, styles.composerInput))
          .value(model.draft)
          .disabled(starting)
          .on("input", ({ value }) => NewThreadPanelMessage.UpdatedDraft({ value }))
          .on(
            "keydown",
            ({ key, shift, composing }) =>
              key === "Enter" && !shift && !composing ? NewThreadPanelMessage.SubmittedNewThread() : undefined,
            { preventDefault: true },
          ),
        h.div.attrs(stylex.attrs(styles.composerActions)).children(
          h.button
            .attr("type", "submit")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary))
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
