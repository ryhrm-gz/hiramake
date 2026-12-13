import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Settings } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { UpdateSettings } from "./Commands"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"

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
    ClickedClose: ($) => $.emit(SettingsPanelEvents.Closed()),
  },
  view: (h, model) => {
    const { settings, connected } = h.props
    const worktreeRoot = settings.worktreeRoot
    const saving = h.isRunning(UpdateSettings)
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
        model.error !== null && h.div.attr("role", "alert").attrs(stylex.attrs(styles.alert)).children(model.error),
        model.saved && model.error === null &&
          h.p.attr("role", "status").attrs(stylex.attrs(styles.status)).children("Saved"),
      ),
    )
  },
})

export const SettingsPanel = SettingsPanelNoDeps.pipe(
  Component.provide(UpdateSettings.layer.pipe(Layer.provide(AdeClient.layer))),
)
