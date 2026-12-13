import * as stylex from "@stylexjs/stylex"
import { Layer, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { PermissionMode, ProviderKind, ProviderPermissionModes } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { StartThread } from "./Commands"
import { sharedStyles } from "./sharedStyles"
import { colors, fonts } from "./tokens.stylex"
import {
  parsePermissionMode,
  parseProviderKind,
  permissionModeOptionsFor,
  providerOptions,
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
  UpdatedPermissionMode: { permissionMode: PermissionMode },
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
  }),
  model: Schema.Struct({
    provider: ProviderKind,
    model: Schema.String,
    permissionMode: PermissionMode,
    draft: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  message: NewThreadPanelMessage,
  events: NewThreadPanelEvents,
}).make({
  init: () => ({
    provider: "claude" as const,
    model: "",
    permissionMode: "default" as const,
    draft: "",
    error: null,
  }),
  update: {
    UpdatedProvider: ($, { provider }) =>
      $.evolve({
        provider,
        permissionMode: (current) =>
          ProviderPermissionModes[provider].includes(current) ? current : "default",
      }),
    UpdatedModel: ($, { value }) => $.evolve({ model: value }),
    UpdatedPermissionMode: ($, { permissionMode }) => $.evolve({ permissionMode }),
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    DismissedError: ($) => $.evolve({ error: null }),
    SubmittedNewThread: ($) => {
      const text = $.model.draft.trim()
      if (text === "" || !$.props.connected) {
        return $.model
      }
      const modelValue = $.model.model.trim()
      return $.evolve({ error: null }).run(
        StartThread.make({
          provider: $.model.provider,
          cwd: $.props.cwd,
          model: modelValue === "" ? null : modelValue,
          permissionMode: $.model.permissionMode,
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
    const { cwd, title, connected } = h.props
    const starting = h.isRunning(StartThread)
    const canSend = connected && model.draft.trim() !== "" && !starting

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
            h.label
              .attr("for", "new-thread-permission-mode")
              .attrs(stylex.attrs(styles.fieldLabel))
              .children("Permission mode"),
            h.select
              .attr("id", "new-thread-permission-mode")
              .attrs(stylex.attrs(sharedStyles.select))
              .value(model.permissionMode)
              .disabled(starting)
              .on("change", ({ value }) =>
                NewThreadPanelMessage.UpdatedPermissionMode({ permissionMode: parsePermissionMode(value) })
              )
              .children(
                permissionModeOptionsFor(model.provider).map((opt) =>
                  h.option.key(opt.value).attr("value", opt.value).children(opt.label)
                ),
              ),
          ),
          h.div.attrs(stylex.attrs(styles.configField)).children(
            h.label.attr("for", "new-thread-model").attrs(stylex.attrs(styles.fieldLabel)).children("Model (optional)"),
            h.input
              .attrs({ id: "new-thread-model", type: "text", placeholder: "default" })
              .attrs(stylex.attrs(sharedStyles.input))
              .value(model.model)
              .disabled(starting)
              .on("input", ({ value }) => NewThreadPanelMessage.UpdatedModel({ value })),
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
