import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import {
  AgentSettings,
  Attachment,
  defaultAgentSettings,
  EffortLevel,
  ProviderCatalogEntry,
  ProviderKind,
  ThreadStatus,
} from "@hiramake/protocol";
import { UploadAttachment } from "../../services/Attachments";
import { InterruptThread, SendTurn, SetEffort, SetModel } from "../../services/Commands";
import {
  effortLabel,
  parseEffortLevel,
  providerLabel,
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { defaultPreferences, SendKey, sendKeyHint } from "../../state/Preferences";
import { selectMenu } from "../kit/SelectMenu";
import { ProviderName } from "../icon/ProviderLogo";
import { defineIcon } from "../icon/Icon";
import { roundButtonClass } from "../kit/lib/styles";
import { PromptCard } from "./PromptCard";
import { PromptInput } from "./PromptInput";
import {
  addFiles,
  clearItems,
  DraftAttachments,
  messageToSend,
  noAttachments,
  removeItem,
  setUploaded,
} from "./lib/draftAttachments";
import { arrivingIconClass, threadColumnClass } from "./lib/styles";
import arrowUpSvg from "@tabler/icons/outline/arrow-up.svg" with { type: "text" };

const SendIcon = defineIcon(arrowUpSvg, { size: 16, strokeWidth: 2 });

export const ThreadComposerModel = Schema.Struct({
  draft: Schema.String,
  attachments: DraftAttachments,
});
export type ThreadComposerModel = typeof ThreadComposerModel.Type;

export const ThreadComposerMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { value: Schema.String },
  AddedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  RejectedFiles: { message: Schema.String },
  UploadedFile: { key: Schema.Int, attachment: Attachment },
  FailedUpload: { key: Schema.Int, message: Schema.String },
  RemovedAttachment: { key: Schema.Int },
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
});
export type ThreadComposerMessage = typeof ThreadComposerMessage.Type;

export const ThreadComposerEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});
export type ThreadComposerEvents = typeof ThreadComposerEvents.Type;

type H = HtmlNS.H<ThreadComposerMessage>;

interface ComposerViewState {
  readonly props: {
    readonly cwd: string;
    readonly provider: ProviderKind;
    readonly status: ThreadStatus;
    readonly model: string | null;
    readonly effort: EffortLevel | null;
    readonly connected: boolean;
    readonly sendKey?: SendKey | undefined;
    readonly agentSettings?: AgentSettings | undefined;
    readonly providerCatalog?: ProviderCatalogEntry | null | undefined;
    readonly modelsLoading?: boolean | undefined;
  };
  readonly draft: string;
  readonly attachments: DraftAttachments;
  readonly sending: boolean;
  readonly interrupting: boolean;
  readonly changingModel: boolean;
  readonly changingEffort: boolean;
}

/**
 * Isolated composer component so typing a draft does not re-render the timeline or approval cards.
 *
 * ```
 * form composer
 * └─ PromptCard
 *    ├─ ComposerInput     PromptInput
 *    ├─ ComposerControls  provider, model and effort
 *    └─ ComposerAction    Send, or Interrupt while a turn runs
 * ```
 */
export const ThreadComposerNoDeps = Html.component({
  name: "ThreadComposer",
  props: Schema.Struct({
    threadId: Schema.String,
    cwd: Schema.String,
    provider: ProviderKind,
    status: ThreadStatus,
    model: Schema.NullOr(Schema.String),
    effort: Schema.NullOr(EffortLevel),
    connected: Schema.Boolean,
    sendKey: Schema.optional(SendKey),
    agentSettings: Schema.optional(AgentSettings),
    providerCatalog: Schema.optional(Schema.NullOr(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
  }),
  model: ThreadComposerModel,
  message: ThreadComposerMessage,
  events: ThreadComposerEvents,
}).make({
  init: () => ({ draft: "", attachments: noAttachments }),
  update: {
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    AddedFiles: ($, { files }) => {
      const { attachments, added } = addFiles($.model.attachments, files);
      return $.evolve({ attachments })
        .emit(ThreadComposerEvents.ClearedError())
        .run(
          ...added.map(({ key, file }) =>
            UploadAttachment.make({ file }).pipe(
              Command.match({
                onSuccess: (attachment) => ThreadComposerMessage.UploadedFile({ key, attachment }),
                onFailure: ({ message }) => ThreadComposerMessage.FailedUpload({ key, message }),
              }),
            ),
          ),
        );
    },
    RejectedFiles: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    UploadedFile: ($, { key, attachment }) =>
      $.evolve({ attachments: setUploaded($.model.attachments, key, attachment) }),
    FailedUpload: ($, { key, message }) =>
      $.evolve({ attachments: removeItem($.model.attachments, key) }).emit(ThreadComposerEvents.Failed({ message })),
    RemovedAttachment: ($, { key }) => $.evolve({ attachments: removeItem($.model.attachments, key) }),
    SubmittedTurn: ($) => {
      const message = messageToSend($.model.draft, $.model.attachments);
      if (message === null || $.props.status !== "idle" || !$.props.connected) {
        return $.model;
      }
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        SendTurn.make({ threadId: $.props.threadId, message }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSendTurn(),
            onFailure: (err) => ThreadComposerMessage.FailedSendTurn({ message: err.message }),
          }),
        ),
      );
    },
    SucceededSendTurn: ($) => $.evolve({ draft: "", attachments: clearItems($.model.attachments) }),
    FailedSendTurn: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    ClickedInterrupt: ($) => {
      if ($.props.status !== "running" || !$.props.connected) return $.model;
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        InterruptThread.make({ threadId: $.props.threadId }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededInterrupt(),
            onFailure: (err) => ThreadComposerMessage.FailedInterrupt({ message: err.message }),
          }),
        ),
      );
    },
    SucceededInterrupt: ($) => $.model,
    FailedInterrupt: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    ChangedModel: ($, { model }) => {
      if (!$.props.connected || $.props.status === "running" || model === "") {
        return $.model;
      }
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        SetModel.make({ threadId: $.props.threadId, model }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSetModel(),
            onFailure: (err) => ThreadComposerMessage.FailedSetModel({ message: err.message }),
          }),
        ),
      );
    },
    SucceededSetModel: ($) => $.model,
    FailedSetModel: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    ChangedEffort: ($, { effort }) => {
      if (!$.props.connected || $.props.status === "running") {
        return $.model;
      }
      const parsed = parseEffortLevel(effort);
      if (parsed === null || parsed === $.props.effort) {
        return $.model;
      }
      return $.emit(ThreadComposerEvents.ClearedError()).run(
        SetEffort.make({ threadId: $.props.threadId, effort: parsed }).pipe(
          Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSetEffort(),
            onFailure: (err) => ThreadComposerMessage.FailedSetEffort({ message: err.message }),
          }),
        ),
      );
    },
    SucceededSetEffort: ($) => $.model,
    FailedSetEffort: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
  },
  view: (h, model) => {
    const state: ComposerViewState = {
      props: h.props,
      draft: model.draft,
      attachments: model.attachments,
      sending: h.isRunning(SendTurn),
      interrupting: h.isRunning(InterruptThread),
      changingModel: h.isRunning(SetModel),
      changingEffort: h.isRunning(SetEffort),
    };
    return h.form
      .class("shrink-0", threadColumnClass)
      .on("submit", ThreadComposerMessage.SubmittedTurn())
      .children(
        PromptCard(h, {
          id: cardId(h),
          attachments: state.attachments.items,
          disabled: !state.props.connected || state.sending,
          onAdded: (files) => ThreadComposerMessage.AddedFiles({ files }),
          onRejected: (message) => ThreadComposerMessage.RejectedFiles({ message }),
          onRemoved: (key) => ThreadComposerMessage.RemovedAttachment({ key }),
          input: ComposerInput(h, state),
          footer: [ComposerControls(h, state), ComposerAction(h, state)],
        }),
      );
  },
});

const cardId = (h: H): string => h.id("card");

/** The message draft, sent with the preferred key. */
const ComposerInput = (h: H, { props, draft, sending }: ComposerViewState) => {
  const sendKey = props.sendKey ?? defaultPreferences.sendKey;
  return PromptInput(h, {
    props: {
      value: draft,
      cwd: props.cwd,
      provider: props.provider,
      sendKey,
      placeholder:
        props.status === "running"
          ? "現在のターンが完了するまでお待ちください…"
          : `${providerLabel(props.provider)} に調査・編集・コマンド実行を依頼… (${sendKeyHint(sendKey)})`,
      disabled: sending,
      variant: "reply",
      anchorId: cardId(h),
    },
    onEmit: {
      Updated: ({ value }) => ThreadComposerMessage.UpdatedDraft({ value }),
      Submitted: () => ThreadComposerMessage.SubmittedTurn(),
    },
  });
};

/** `div`: the thread's provider, which is fixed, its model and, when it has levels, its effort. */
const ComposerControls = (h: H, state: ComposerViewState) => {
  const { props, changingModel, changingEffort } = state;
  const agentSettings = props.agentSettings ?? defaultAgentSettings;
  const modelsLoading = props.modelsLoading === true;
  const visibleModels = visibleModelsForProvider(props.providerCatalog, agentSettings);
  const modelSelect = resolveThreadModelSelect(props.model, visibleModels, props.providerCatalog);
  const supportedEfforts = supportedEffortsForModel(props.model, props.providerCatalog);
  const effortSelect = resolveEffortSelect(props.effort, supportedEfforts);
  return h.div.class("ml-auto flex items-center min-w-0").children(
    h.span
      .attr("data-testid", "thread-provider")
      .class("shrink-0 px-2 text-xs text-tx-2")
      .children(ProviderName(h, props.provider)),
    selectMenu(h, {
      key: "model",
      label: "Model",
      fieldClass: "min-w-0",
      labelClass: "sr-only",
      variant: "quiet",
      value: modelSelect.value,
      options: modelSelect.options.map((opt) => ({ value: opt.id, label: opt.name })),
      disabled:
        !props.connected ||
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
        fieldClass: "min-w-0",
        labelClass: "sr-only",
        variant: "quiet",
        value: effortSelect.value,
        options: [
          ...(effortSelect.value === "" ? [{ value: "", label: "デフォルト" }] : []),
          ...effortSelect.options.map((level) => ({ value: level, label: effortLabel(level) })),
        ],
        disabled:
          !props.connected ||
          changingEffort ||
          changingModel ||
          props.status === "running" ||
          (modelsLoading && supportedEfforts.length === 0 && props.effort === null),
        onPick: (value) => ThreadComposerMessage.ChangedEffort({ effort: value }),
      }),
  );
};

/** `button`: Interrupt while a turn runs, else Send. */
const ComposerAction = (h: H, { props, draft, attachments, sending, interrupting }: ComposerViewState) =>
  props.status === "running"
    ? Button(h, {
        props: { disabled: !props.connected || interrupting },
        onPress: ThreadComposerMessage.ClickedInterrupt(),
      })
        .key("interrupt")
        .attrs({ "aria-label": "中断", "aria-busy": interrupting ? "true" : undefined })
        .class(roundButtonClass, interrupting && "motion-safe:animate-pulse")
        .children(h.span.attr("aria-hidden", "true").class("size-2.5 rounded-[2px] bg-current", arrivingIconClass))
    : Button(h, {
        props: { type: "submit", disabled: !props.connected || messageToSend(draft, attachments) === null || sending },
      })
        .key("send")
        .attrs({ "aria-label": "送信", "aria-busy": sending ? "true" : undefined })
        .class(roundButtonClass, sending && "motion-safe:animate-pulse")
        .children(SendIcon(h).class(arrivingIconClass));
