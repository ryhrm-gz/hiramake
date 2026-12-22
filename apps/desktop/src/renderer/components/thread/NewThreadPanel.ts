import { Layer, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AgentSettingsMap, Attachment, defaultSettings, ProviderCatalogEntry, ProviderKind } from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import { UploadAttachment } from "../../services/Attachments";
import { StartThread } from "../../services/Commands";
import { ProviderLogo } from "../icon/ProviderLogo";
import { selectMenu } from "../kit/SelectMenu";
import {
  catalogForProvider,
  effortLabel,
  parseProviderKind,
  providerOptions,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  tildePath,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { defaultPreferences, SendKey, sendKeyHint } from "../../state/Preferences";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { roundButtonClass } from "../kit/lib/styles";
import { attachmentsLayer, PromptCard } from "./PromptCard";
import { PromptInput, promptQueriesLayer } from "./PromptInput";
import {
  addFiles,
  clearItems,
  DraftAttachments,
  messageToSend,
  noAttachments,
  removeItem,
  setUploaded,
} from "./lib/draftAttachments";
import { newThreadColumnClass, threadAlertClass, threadPaneClass } from "./lib/styles";
import arrowUpSvg from "@tabler/icons/outline/arrow-up.svg" with { type: "text" };
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };

const FolderIcon = defineIcon(folderSvg, { size: 14 });
const SendIcon = defineIcon(arrowUpSvg, { size: 16, strokeWidth: 2 });

export const NewThreadConfigRowMessage = UiSchema.TaggedEnum({
  ChangedProvider: { provider: ProviderKind },
  ChangedModel: { value: Schema.String },
  ChangedEffort: { value: Schema.String },
});
export type NewThreadConfigRowMessage = typeof NewThreadConfigRowMessage.Type;

export const NewThreadConfigRowEvents = UiSchema.TaggedEnum({
  ChangedProvider: { provider: ProviderKind },
  ChangedModel: { value: Schema.String },
  ChangedEffort: { value: Schema.String },
});
export type NewThreadConfigRowEvents = typeof NewThreadConfigRowEvents.Type;

export const NewThreadPanelMessage = UiSchema.TaggedEnum({
  UpdatedProvider: { provider: ProviderKind },
  UpdatedModel: { value: Schema.String },
  UpdatedEffort: { value: Schema.String },
  UpdatedDraft: { value: Schema.String },
  AddedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  RejectedFiles: { message: Schema.String },
  UploadedFile: { key: Schema.Int, attachment: Attachment },
  FailedUpload: { key: Schema.Int, message: Schema.String },
  RemovedAttachment: { key: Schema.Int },
  DismissedError: {},
  SubmittedNewThread: {},
  SucceededStartThread: { threadId: Schema.String },
  FailedStartThread: { message: Schema.String },
});

export const NewThreadPanelEvents = UiSchema.TaggedEnum({
  Started: { threadId: Schema.String },
});

type H = Html.H<typeof NewThreadPanelMessage.Type>;

const NewThreadPanelModel = Schema.Struct({
  provider: ProviderKind,
  model: Schema.String,
  effort: Schema.String,
  effortTouched: Schema.Boolean,
  draft: Schema.String,
  attachments: DraftAttachments,
  error: Schema.NullOr(Schema.String),
});
type NewThreadPanelModel = typeof NewThreadPanelModel.Type;

/**
 * ```
 * section panel
 * └─ div column (centered in the pane)
 *    ├─ NewThreadAlert (while there is an error)
 *    ├─ NewThreadContext
 *    └─ NewThreadComposer
 * ```
 */
export const NewThreadPanelNoDeps = Html.component({
  name: "NewThreadPanel",
  props: Schema.Struct({
    /** Folder the thread runs in: a project folder or one of its worktrees. */
    cwd: Schema.String,
    /** The user's home folder, shown as `~`. */
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
    title: Schema.String,
    connected: Schema.Boolean,
    sendKey: Schema.optional(SendKey),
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
    attachments: noAttachments,
    error: null,
  }),
  update: {
    UpdatedProvider: ($, { provider }) => $.evolve({ provider, model: "", effort: "", effortTouched: false }),
    UpdatedModel: ($, { value }) => $.evolve({ model: value }),
    UpdatedEffort: ($, { value }) => $.evolve({ effort: value, effortTouched: true }),
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    AddedFiles: ($, { files }) => {
      const { attachments, added } = addFiles($.model.attachments, files);
      return $.evolve({ attachments, error: null }).run(
        ...added.map(({ key, file }) =>
          UploadAttachment.make({ file }).pipe(
            Command.match({
              onSuccess: (attachment) => NewThreadPanelMessage.UploadedFile({ key, attachment }),
              onFailure: ({ message }) => NewThreadPanelMessage.FailedUpload({ key, message }),
            }),
          ),
        ),
      );
    },
    RejectedFiles: ($, { message }) => $.evolve({ error: message }),
    UploadedFile: ($, { key, attachment }) =>
      $.evolve({ attachments: setUploaded($.model.attachments, key, attachment) }),
    FailedUpload: ($, { key, message }) =>
      $.evolve({ attachments: removeItem($.model.attachments, key), error: message }),
    RemovedAttachment: ($, { key }) => $.evolve({ attachments: removeItem($.model.attachments, key) }),
    DismissedError: ($) => $.evolve({ error: null }),
    SubmittedNewThread: ($) => {
      const message = messageToSend($.model.draft, $.model.attachments);
      if (message === null || !$.props.connected) {
        return $.model;
      }
      const provider = $.model.provider;
      const agentSettings = ($.props.agentsSettings ?? defaultSettings.agents)[provider];
      const catalog = catalogForProvider($.props.providerCatalog, provider);
      const visible = visibleModelsForProvider(catalog, agentSettings);
      const effectiveModel = resolveNewThreadModel($.model.model, visible, catalog, agentSettings.defaultModel);
      const effectiveEffort = resolveNewThreadEffort(
        $.model.effort,
        effectiveModel,
        catalog,
        agentSettings.defaultEffort,
      );
      const explicitEffort =
        effectiveEffort.value !== "" && ($.model.effortTouched || agentSettings.defaultEffort !== null)
          ? effectiveEffort.value
          : null;
      return $.evolve({ error: null }).run(
        StartThread.make({
          provider,
          cwd: $.props.cwd,
          model: effectiveModel === "" ? null : effectiveModel,
          effort: explicitEffort,
          initialMessage: message,
        }).pipe(
          Command.match({
            onSuccess: ({ threadId }) => NewThreadPanelMessage.SucceededStartThread({ threadId }),
            onFailure: (err) => NewThreadPanelMessage.FailedStartThread({ message: err.message }),
          }),
        ),
      );
    },
    SucceededStartThread: ($, { threadId }) =>
      $.evolve({ draft: "", attachments: clearItems($.model.attachments), error: null }).emit(
        NewThreadPanelEvents.Started({ threadId }),
      ),
    FailedStartThread: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) =>
    h.section.class("flex-1 min-h-0 overflow-y-auto flex flex-col bg-bg", threadPaneClass).children(
      h.div.class(newThreadColumnClass, "py-6 flex flex-col gap-2").children(
        model.error !== null && NewThreadAlert(h, model.error),
        NewThreadContext(h, h.props),
        NewThreadComposer(h, {
          model,
          cwd: h.props.cwd,
          connected: h.props.connected,
          sendKey: h.props.sendKey ?? defaultPreferences.sendKey,
          agentsSettings: h.props.agentsSettings ?? defaultSettings.agents,
          providerCatalog: h.props.providerCatalog,
          modelsLoading: h.props.modelsLoading === true,
          starting: h.isRunning(StartThread),
        }),
      ),
    ),
});

/** `div`: the worktree the thread will run in, and its folder. */
const NewThreadContext = (
  h: H,
  props: { readonly title: string; readonly cwd: string; readonly homeDir?: string | null | undefined },
) =>
  h.div.class("flex items-center gap-2 px-3 text-tx-2").children(
    FolderIcon(h),
    h.h2.class("min-w-0 truncate text-sm text-tx").children(props.title),
    h.span
      .attr("title", props.cwd)
      .class("min-w-0 shrink-2 truncate text-xs")
      .children(tildePath(props.cwd, props.homeDir ?? null)),
  );

/** `div`: why the thread did not start, dismissable. */
const NewThreadAlert = (h: H, error: string) =>
  h.div
    .attr("role", "alert")
    .class(threadAlertClass)
    .children(
      h.span.class("min-w-0 wrap-anywhere").children(error),
      Button(h, { onPress: NewThreadPanelMessage.DismissedError() })
        .class("shrink-0 inline-flex p-0.5 cursor-pointer")
        .attr("aria-label", "エラーを閉じる")
        .children(CloseIcon(h)),
    );

interface NewThreadComposerState {
  readonly cwd: string;
  readonly model: NewThreadPanelModel;
  readonly connected: boolean;
  readonly sendKey: SendKey;
  readonly agentsSettings: AgentSettingsMap;
  readonly providerCatalog: ReadonlyArray<ProviderCatalogEntry> | undefined;
  readonly modelsLoading: boolean;
  /** The thread is being started. */
  readonly starting: boolean;
}

/**
 * ```
 * form composer
 * └─ PromptCard
 *    ├─ PromptInput         the first message
 *    ├─ NewThreadConfigRow  provider, model, effort
 *    └─ button              Send
 * ```
 */
const NewThreadComposer = (h: H, state: NewThreadComposerState) => {
  const { model, starting } = state;
  const canSend = state.connected && messageToSend(model.draft, model.attachments) !== null && !starting;
  const cardId = h.id("card");
  return h.form.on("submit", NewThreadPanelMessage.SubmittedNewThread()).children(
    PromptCard(h, {
      id: cardId,
      attachments: model.attachments.items,
      disabled: !state.connected || starting,
      onAdded: (files) => NewThreadPanelMessage.AddedFiles({ files }),
      onRejected: (message) => NewThreadPanelMessage.RejectedFiles({ message }),
      onRemoved: (key) => NewThreadPanelMessage.RemovedAttachment({ key }),
      input: PromptInput(h, {
        props: {
          value: model.draft,
          cwd: state.cwd,
          provider: model.provider,
          sendKey: state.sendKey,
          placeholder: `作業内容を入力… (${sendKeyHint(state.sendKey)})`,
          disabled: starting,
          variant: "start",
          anchorId: cardId,
        },
        onEmit: {
          Updated: ({ value }) => NewThreadPanelMessage.UpdatedDraft({ value }),
          Submitted: () => NewThreadPanelMessage.SubmittedNewThread(),
        },
      }),
      footer: [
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
        Button(h, { props: { type: "submit", disabled: !canSend } })
          .attrs({ "aria-label": "送信", "aria-busy": starting ? "true" : undefined })
          .class(roundButtonClass, starting && "motion-safe:animate-pulse")
          .children(SendIcon(h)),
      ],
    }),
  );
};

/**
 * Isolated provider/model/effort controls so typing a prompt draft does not
 * re-render the three select menus.
 *
 * `div`: the provider, its model, and (when the model has levels) the effort.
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
    const { provider, model, effort, starting, modelsLoading } = h.props;
    const agentSettings = h.props.agentsSettings[provider];
    const catalog = catalogForProvider(h.props.providerCatalog, provider);
    const visibleModels = visibleModelsForProvider(catalog, agentSettings);
    const selectedModel = resolveNewThreadModel(model, visibleModels, catalog, agentSettings.defaultModel);
    const effortSelect = resolveNewThreadEffort(effort, selectedModel, catalog, agentSettings.defaultEffort);
    return h.div.class("ml-auto min-w-0 flex items-center").children(
      selectMenu(h, {
        key: "provider",
        label: "Provider",
        fieldClass: "shrink-0",
        labelClass: "sr-only",
        variant: "quiet",
        value: provider,
        options: providerOptions,
        optionIcon: (value) => ProviderLogo(h, parseProviderKind(value), { size: "14px" }),
        disabled: starting,
        onPick: (value) => NewThreadConfigRowMessage.ChangedProvider({ provider: parseProviderKind(value) }),
      }),
      selectMenu(h, {
        key: "model",
        label: "Model",
        fieldClass: "min-w-0",
        labelClass: "sr-only",
        variant: "quiet",
        value: selectedModel,
        options:
          visibleModels.length === 0
            ? [{ value: "", label: modelsLoading ? "読み込み中…" : "デフォルト" }]
            : visibleModels.map((opt) => ({ value: opt.id, label: opt.name })),
        disabled: starting || (modelsLoading && visibleModels.length === 0),
        onPick: (value) => NewThreadConfigRowMessage.ChangedModel({ value }),
      }),
      effortSelect.options.length > 0 &&
        selectMenu(h, {
          key: "effort",
          label: "Effort",
          fieldClass: "shrink-0",
          labelClass: "sr-only",
          variant: "quiet",
          value: effortSelect.value,
          options: [
            ...(agentSettings.defaultEffort === null && catalog?.defaultEffort == null
              ? [{ value: "", label: "デフォルト" }]
              : []),
            ...effortSelect.options.map((level) => ({ value: level, label: effortLabel(level) })),
          ],
          disabled: starting,
          onPick: (value) => NewThreadConfigRowMessage.ChangedEffort({ value }),
        }),
    );
  },
});

export const NewThreadPanel = NewThreadPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(StartThread.layer, promptQueriesLayer, attachmentsLayer).pipe(Layer.provide(HiramakeClient.layer)),
  ),
);
