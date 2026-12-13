import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  EffortLevel,
  PermissionMode,
  ProviderCatalogEntry,
  ProviderKind,
  ProviderKinds,
  Settings,
} from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { UpdateSettings } from "./Commands"
import { RefreshProviderModels } from "./ProviderQueries"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"
import {
  catalogForProvider,
  effortOptionsForProvider,
  parseEffortLevel,
  parsePermissionMode,
  permissionModeOptionsFor,
  providerLabel,
  visibleModelsForProvider,
} from "./WorkspaceState"

/** Shown when no folder is set; the server owns the actual default. */
export const defaultWorktreeRootLabel = "~/ryhrm-gz-ade"

const styles = stylex.create({
  panel: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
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
  title: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
  },
  body: {
    paddingBlock: 20,
    paddingInline: 20,
    maxWidth: 640,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  sectionTitle: {
    margin: 0,
    fontSize: 13,
    fontWeight: 600,
  },
  hint: {
    margin: 0,
    fontSize: 12,
    color: colors.textSecondary,
  },
  code: {
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  form: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  actions: {
    display: "flex",
    gap: 8,
  },
  alert: {
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: 6,
    backgroundColor: colors.dangerBgSoft,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    fontSize: 12,
  },
  status: {
    fontSize: 12,
    color: colors.success,
  },
  divider: {
    marginBlock: 8,
    height: 1,
    borderWidth: 0,
    backgroundColor: colors.border,
  },
  checkboxRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
    fontSize: 13,
    cursor: "pointer",
  },
  checkbox: {
    marginTop: 3,
    accentColor: colors.accent,
  },
  sectionHeaderRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    flexWrap: "wrap",
  },
  smallBtn: {
    paddingBlock: 4,
    paddingInline: 10,
    fontSize: 12,
  },
  agentList: {
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  agentCard: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  agentCardTitle: {
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  fieldLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  modelsHeaderRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  modelsTitleGroup: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  modelsCount: {
    fontSize: 11,
    color: colors.textMuted,
  },
  modelsBulkActions: {
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  textLinkBtn: {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    paddingBlock: 2,
    paddingInline: 4,
    fontFamily: "inherit",
    fontSize: 12,
    color: { default: colors.link, ":hover:enabled": colors.linkHover },
    cursor: { default: "pointer", ":disabled": "not-allowed" },
    opacity: { default: null, ":disabled": 0.45 },
  },
  modelChecklist: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    maxHeight: 240,
    overflowY: "auto",
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgInput,
  },
  modelOptionRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
    fontSize: 13,
    cursor: "pointer",
  },
  modelOptionText: {
    display: "flex",
    flexDirection: "column",
    gap: 1,
    minWidth: 0,
  },
  modelOptionTitleRow: {
    display: "flex",
    alignItems: "baseline",
    gap: 6,
    flexWrap: "wrap",
  },
  modelOptionId: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textMuted,
  },
  modelOptionDesc: {
    fontSize: 11,
    color: colors.textSecondary,
  },
})

export const SettingsPanelMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  SubmittedSettings: {},
  ClickedUseDefault: {},
  SucceededUpdateSettings: {},
  FailedUpdateSettings: { message: Schema.String },
  ChangedWorktreeRoot: { worktreeRoot: Schema.NullOr(Schema.String) },
  ToggledDeleteThreads: { checked: Schema.Boolean },
  ToggledDeleteBranch: { checked: Schema.Boolean },
  ChangedAgentPermissionMode: { provider: ProviderKind, permissionMode: PermissionMode },
  ChangedAgentDefaultModel: { provider: ProviderKind, model: Schema.NullOr(Schema.String) },
  ChangedAgentDefaultEffort: { provider: ProviderKind, effort: Schema.NullOr(EffortLevel) },
  ToggledAgentModel: { provider: ProviderKind, modelId: Schema.String, checked: Schema.Boolean },
  ClickedSelectAllAgentModels: { provider: ProviderKind },
  ClickedClearAgentModels: { provider: ProviderKind },
  ClickedRefreshModels: {},
  SucceededRefreshModels: {},
  FailedRefreshModels: { message: Schema.String },
  ClickedClose: {},
})

export const SettingsPanelEvents = UiSchema.TaggedEnum({
  Closed: {},
})

export const SettingsPanelNoDeps = Html.component({
  name: "SettingsPanel",
  props: Schema.Struct({
    settings: Settings,
    connected: Schema.Boolean,
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
    modelsError: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: Schema.Struct({
    draft: Schema.String,
    error: Schema.NullOr(Schema.String),
    saved: Schema.Boolean,
  }),
  message: SettingsPanelMessage,
  events: SettingsPanelEvents,
}).make({
  init: ($) => ({ draft: $.props.settings.worktreeRoot ?? "", error: null, saved: false }),
  onPropsChange: (props, previous) =>
    props.settings.worktreeRoot === previous.settings.worktreeRoot
      ? undefined
      : SettingsPanelMessage.ChangedWorktreeRoot({ worktreeRoot: props.settings.worktreeRoot }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value, saved: false }),
    SubmittedSettings: ($) => {
      if (!$.props.connected) return $.model
      const value = $.model.draft.trim()
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ worktreeRoot: value === "" ? null : value }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedUseDefault: ($) => {
      if (!$.props.connected) return $.model
      return $.evolve({ draft: "", error: null, saved: false }).run(
        UpdateSettings.make({ worktreeRoot: null }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    SucceededUpdateSettings: ($) => $.evolve({ saved: true }),
    FailedUpdateSettings: ($, { message }) => $.evolve({ error: message }),
    ChangedWorktreeRoot: ($, { worktreeRoot }) => $.evolve({ draft: worktreeRoot ?? "" }),
    // Applied right away; the checkbox shows the server's value once the update arrives.
    ToggledDeleteBranch: ($, { checked }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ deleteBranchWithWorktree: checked }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ToggledDeleteThreads: ($, { checked }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ deleteThreadsWithWorktree: checked }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ChangedAgentPermissionMode: ($, { provider, permissionMode }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { permissionMode } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ChangedAgentDefaultModel: ($, { provider, model }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { defaultModel: model } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ChangedAgentDefaultEffort: ($, { provider, effort }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { defaultEffort: effort } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ToggledAgentModel: ($, { provider, modelId, checked }) => {
      if (!$.props.connected) return $.model
      const catalogModels = catalogForProvider($.props.providerCatalog, provider)?.models ?? []
      const catalogIds = catalogModels.map((m) => m.id)
      const agentSettings = $.props.settings.agents[provider]
      const currentVisible = agentSettings.visibleModels
      const currentSet = new Set(currentVisible ?? catalogIds)
      if (checked) {
        currentSet.add(modelId)
      } else {
        currentSet.delete(modelId)
      }
      const nextList = catalogIds.length > 0
        ? catalogIds.filter((id) => currentSet.has(id))
        : Array.from(currentSet)
      const allSelected = catalogIds.length > 0 && catalogIds.every((id) => currentSet.has(id))
      const visibleModels = allSelected ? null : nextList
      const clearsDefaultModel = agentSettings.defaultModel !== null && !currentSet.has(agentSettings.defaultModel)
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({
          agents: {
            [provider]: {
              visibleModels,
              ...(clearsDefaultModel ? { defaultModel: null } : {}),
            },
          },
        }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedSelectAllAgentModels: ($, { provider }) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({ agents: { [provider]: { visibleModels: null } } }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedClearAgentModels: ($, { provider }) => {
      if (!$.props.connected) return $.model
      const clearsDefaultModel = $.props.settings.agents[provider].defaultModel !== null
      return $.evolve({ error: null, saved: false }).run(
        UpdateSettings.make({
          agents: {
            [provider]: {
              visibleModels: [],
              ...(clearsDefaultModel ? { defaultModel: null } : {}),
            },
          },
        }).pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
            onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
          }),
        ),
      )
    },
    ClickedRefreshModels: ($) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null }).run(
        RefreshProviderModels.make().pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededRefreshModels(),
            onFailure: (err) => SettingsPanelMessage.FailedRefreshModels({ message: err.message }),
          }),
        ),
      )
    },
    SucceededRefreshModels: ($) => $.model,
    FailedRefreshModels: ($, { message }) => $.evolve({ error: message }),
    ClickedClose: ($) => $.emit(SettingsPanelEvents.Closed()),
  },
  view: (h, model) => {
    const { settings, connected, providerCatalog, modelsLoading, modelsError } = h.props
    const worktreeRoot = settings.worktreeRoot
    const saving = h.isRunning(UpdateSettings)
    const refreshing = h.isRunning(RefreshProviderModels)
    const unchanged = model.draft.trim() === (worktreeRoot ?? "")

    return h.section.attrs(stylex.attrs(styles.panel)).children(
      h.header.attrs(stylex.attrs(styles.header)).children(
        h.h2.attrs(stylex.attrs(styles.title)).children("Settings"),
        h.button
          .attr("type", "button")
          .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary))
          .on("click", SettingsPanelMessage.ClickedClose())
          .children("Close"),
      ),
      h.div.attrs(stylex.attrs(styles.body)).children(
        h.h3.attrs(stylex.attrs(styles.sectionTitle)).children("Worktree folder"),
        h.p.attrs(stylex.attrs(styles.hint)).children(
          "New worktrees are created as ",
          h.span.attrs(stylex.attrs(styles.code)).children("<folder>/<project>/<branch>"),
          ". Projects with the same folder name get their own folder. Leave empty to use the default (",
          h.span.attrs(stylex.attrs(styles.code)).children(defaultWorktreeRootLabel),
          "). Existing worktrees stay where they are.",
        ),
        h.form.attrs(stylex.attrs(styles.form)).on("submit", SettingsPanelMessage.SubmittedSettings()).children(
          h.input
            .attrs({
              type: "text",
              "aria-label": "Worktree folder",
              placeholder: defaultWorktreeRootLabel,
              spellcheck: "false",
            })
            .attrs(stylex.attrs(sharedStyles.input))
            .value(model.draft)
            .disabled(saving)
            .on("input", ({ value }) => SettingsPanelMessage.UpdatedDraft({ value })),
          h.div.attrs(stylex.attrs(styles.actions)).children(
            h.button
              .attr("type", "submit")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary))
              .disabled(!connected || saving || unchanged)
              .children(saving ? "Saving…" : "Save"),
            h.button
              .attr("type", "button")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary))
              .disabled(!connected || saving || worktreeRoot === null)
              .on("click", SettingsPanelMessage.ClickedUseDefault())
              .children("Use default"),
          ),
        ),
        h.hr.attrs(stylex.attrs(styles.divider)),
        h.h3.attrs(stylex.attrs(styles.sectionTitle)).children("Deleting worktrees"),
        h.label.attrs(stylex.attrs(styles.checkboxRow)).children(
          h.input
            .attrs({ type: "checkbox" })
            .attrs(stylex.attrs(styles.checkbox))
            .checked(settings.deleteThreadsWithWorktree)
            .disabled(!connected || saving)
            .on("change", ({ checked }) => SettingsPanelMessage.ToggledDeleteThreads({ checked })),
          h.span("Also delete the worktree's threads"),
        ),
        h.p.attrs(stylex.attrs(styles.hint)).children(
          "When off, a deleted worktree's threads stay in the project folder's history as read-only.",
        ),
        h.label.attrs(stylex.attrs(styles.checkboxRow)).children(
          h.input
            .attrs({ type: "checkbox" })
            .attrs(stylex.attrs(styles.checkbox))
            .checked(settings.deleteBranchWithWorktree)
            .disabled(!connected || saving)
            .on("change", ({ checked }) => SettingsPanelMessage.ToggledDeleteBranch({ checked })),
          h.span("Also delete the worktree's local branch"),
        ),
        h.p.attrs(stylex.attrs(styles.hint)).children(
          "The branch is force-deleted, including commits not merged or pushed elsewhere.",
        ),
        h.hr.attrs(stylex.attrs(styles.divider)),
        h.div.attrs(stylex.attrs(styles.sectionHeaderRow)).children(
          h.h3.attrs(stylex.attrs(styles.sectionTitle)).children("Agents"),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.smallBtn))
            .disabled(!connected || refreshing || modelsLoading === true)
            .on("click", SettingsPanelMessage.ClickedRefreshModels())
            .children(refreshing ? "Refreshing…" : "Refresh models"),
        ),
        h.p.attrs(stylex.attrs(styles.hint)).children(
          "Configure each agent's permission mode, default model and effort, and which models appear in the prompt input.",
        ),
        modelsError != null &&
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.alert)).children(modelsError),
        h.div.attrs(stylex.attrs(styles.agentList)).children(
          ProviderKinds.map((provider) => {
            const label = providerLabel(provider)
            const agentSettings = settings.agents[provider]
            const entry = catalogForProvider(providerCatalog, provider)
            const catalogModels = entry?.models ?? []
            const visibleSet = agentSettings.visibleModels === null ? null : new Set(agentSettings.visibleModels)
            const visibleModels = visibleModelsForProvider(entry, agentSettings)
            const defaultModelOptions =
              agentSettings.defaultModel !== null && !visibleModels.some((m) => m.id === agentSettings.defaultModel)
                ? [{ id: agentSettings.defaultModel, name: agentSettings.defaultModel }, ...visibleModels]
                : visibleModels
            const selectedCount = visibleSet === null
              ? catalogModels.length
              : catalogModels.filter((m) => visibleSet.has(m.id)).length
            const permSelectId = `agent-permission-${provider}`
            const defaultModelSelectId = `agent-default-model-${provider}`
            const defaultEffortSelectId = `agent-default-effort-${provider}`

            return h.section
              .key(provider)
              .attr("aria-label", label)
              .attrs(stylex.attrs(styles.agentCard))
              .children(
                h.h4.attrs(stylex.attrs(styles.agentCardTitle)).children(label),
                h.div.attrs(stylex.attrs(styles.field)).children(
                  h.label.attr("for", permSelectId).attrs(stylex.attrs(styles.fieldLabel)).children("Permission mode"),
                  h.select
                    .attr("id", permSelectId)
                    .attrs(stylex.attrs(sharedStyles.select))
                    .value(agentSettings.permissionMode)
                    .disabled(!connected || saving)
                    .on("change", ({ value }) =>
                      SettingsPanelMessage.ChangedAgentPermissionMode({
                        provider,
                        permissionMode: parsePermissionMode(value),
                      })
                    )
                    .children(
                      permissionModeOptionsFor(provider).map((opt) =>
                        h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                      ),
                    ),
                ),
                h.div.attrs(stylex.attrs(styles.field)).children(
                  h.label.attr("for", defaultModelSelectId).attrs(stylex.attrs(styles.fieldLabel)).children(
                    "Default model",
                  ),
                  h.select
                    .attr("id", defaultModelSelectId)
                    .attrs(stylex.attrs(sharedStyles.select))
                    .value(agentSettings.defaultModel ?? "")
                    .disabled(!connected || saving || (modelsLoading === true && defaultModelOptions.length === 0))
                    .on("change", ({ value }) =>
                      SettingsPanelMessage.ChangedAgentDefaultModel({
                        provider,
                        model: value === "" ? null : value,
                      })
                    )
                    .children(
                      h.option.key("__agent_default__").attr("value", "").children("Agent default"),
                      defaultModelOptions.map((opt) =>
                        h.option.key(opt.id).attr("value", opt.id).children(opt.name)
                      ),
                    ),
                ),
                h.div.attrs(stylex.attrs(styles.field)).children(
                  h.label.attr("for", defaultEffortSelectId).attrs(stylex.attrs(styles.fieldLabel)).children(
                    "Default effort",
                  ),
                  h.select
                    .attr("id", defaultEffortSelectId)
                    .attrs(stylex.attrs(sharedStyles.select))
                    .value(agentSettings.defaultEffort ?? "")
                    .disabled(!connected || saving)
                    .on("change", ({ value }) =>
                      SettingsPanelMessage.ChangedAgentDefaultEffort({
                        provider,
                        effort: parseEffortLevel(value),
                      })
                    )
                    .children(
                      h.option.key("__agent_default__").attr("value", "").children("Agent default"),
                      effortOptionsForProvider(provider).map((opt) =>
                        h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                      ),
                    ),
                ),
                h.div.attrs(stylex.attrs(styles.field)).children(
                  h.div.attrs(stylex.attrs(styles.modelsHeaderRow)).children(
                    h.div.attrs(stylex.attrs(styles.modelsTitleGroup)).children(
                      h.span.attrs(stylex.attrs(styles.fieldLabel)).children("Models in prompt input"),
                      catalogModels.length > 0 &&
                        h.span.attrs(stylex.attrs(styles.modelsCount)).children(
                          `${selectedCount} / ${catalogModels.length} shown`,
                        ),
                    ),
                    catalogModels.length > 0 &&
                      h.div.attrs(stylex.attrs(styles.modelsBulkActions)).children(
                        h.button
                          .attr("type", "button")
                          .attrs(stylex.attrs(styles.textLinkBtn))
                          .disabled(!connected || saving || agentSettings.visibleModels === null)
                          .on("click", SettingsPanelMessage.ClickedSelectAllAgentModels({ provider }))
                          .children("Select all"),
                        h.button
                          .attr("type", "button")
                          .attrs(stylex.attrs(styles.textLinkBtn))
                          .disabled(
                            !connected ||
                              saving ||
                              (agentSettings.visibleModels !== null && agentSettings.visibleModels.length === 0),
                          )
                          .on("click", SettingsPanelMessage.ClickedClearAgentModels({ provider }))
                          .children("Clear"),
                      ),
                  ),
                  entry?.error != null
                    ? h.div.attr("role", "alert").attrs(stylex.attrs(styles.alert)).children(entry.error)
                    : catalogModels.length === 0
                    ? h.p.attrs(stylex.attrs(styles.hint)).children(
                      modelsLoading === true ? "Loading available models…" : "No models reported.",
                    )
                    : h.div.attrs(stylex.attrs(styles.modelChecklist)).children(
                      catalogModels.map((opt) => {
                        const checked = visibleSet === null || visibleSet.has(opt.id)
                        return h.label.key(opt.id).attrs(stylex.attrs(styles.modelOptionRow)).children(
                          h.input
                            .attrs({ type: "checkbox" })
                            .attrs(stylex.attrs(styles.checkbox))
                            .checked(checked)
                            .disabled(!connected || saving)
                            .on("change", ({ checked: nextChecked }) =>
                              SettingsPanelMessage.ToggledAgentModel({
                                provider,
                                modelId: opt.id,
                                checked: nextChecked,
                              })
                            ),
                          h.span.attrs(stylex.attrs(styles.modelOptionText)).children(
                            h.span.attrs(stylex.attrs(styles.modelOptionTitleRow)).children(
                              h.span(opt.name),
                              opt.name !== opt.id &&
                                h.span.attrs(stylex.attrs(styles.modelOptionId)).children(opt.id),
                            ),
                            opt.description !== undefined &&
                              opt.description !== "" &&
                              h.span.attrs(stylex.attrs(styles.modelOptionDesc)).children(opt.description),
                          ),
                        )
                      }),
                    ),
                  catalogModels.length > 0 &&
                    selectedCount === 0 &&
                    h.p.attrs(stylex.attrs(styles.hint)).children(
                      "No models selected — the prompt input will fall back to the agent default.",
                    ),
                ),
              )
          }),
        ),
        model.error !== null && h.div.attr("role", "alert").attrs(stylex.attrs(styles.alert)).children(model.error),
        model.saved && model.error === null &&
          h.p.attr("role", "status").attrs(stylex.attrs(styles.status)).children("Saved"),
      ),
    )
  },
})

export const SettingsPanel = SettingsPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(UpdateSettings.layer, RefreshProviderModels.layer).pipe(Layer.provide(AdeClient.layer)),
  ),
)
