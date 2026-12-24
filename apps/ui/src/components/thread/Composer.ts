import { Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  AgentSettings,
  defaultAgentSettings,
  EffortLevel,
  ProviderCatalogEntry,
  ProviderKind,
  ThreadStatus,
} from "@hiramake/protocol";
import { ComposerAction, ComposerDraft, type ComposerMenu } from "@hiramake/protocol/window";
import { InterruptThread, SendTurn, SetEffort, SetModel } from "../../services/Commands";
import {
  effortLabel,
  parseEffortLevel,
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { ComposerRoom } from "./ComposerRoom";
import { clearDraft, composerActions, editDraft, emptyDraft, messageToSend } from "./lib/composerDraft";
import { threadColumnClass } from "./lib/styles";

export const ThreadComposerModel = Schema.Struct({ draft: ComposerDraft });
export type ThreadComposerModel = typeof ThreadComposerModel.Type;

export const ThreadComposerMessage = UiSchema.TaggedEnum({
  Acted: { action: ComposerAction },
  SucceededSendTurn: {},
  FailedSendTurn: { message: Schema.String },
  SucceededInterrupt: {},
  FailedInterrupt: { message: Schema.String },
  SucceededSetModel: {},
  FailedSetModel: { message: Schema.String },
  SucceededSetEffort: {},
  FailedSetEffort: { message: Schema.String },
});
export type ThreadComposerMessage = typeof ThreadComposerMessage.Type;

export const ThreadComposerEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});
export type ThreadComposerEvents = typeof ThreadComposerEvents.Type;

const ThreadComposerProps = Schema.Struct({
  threadId: Schema.String,
  cwd: Schema.String,
  provider: ProviderKind,
  status: ThreadStatus,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
  connected: Schema.Boolean,
  agentSettings: Schema.optional(AgentSettings),
  providerCatalog: Schema.optional(Schema.NullOr(ProviderCatalogEntry)),
  modelsLoading: Schema.optional(Schema.Boolean),
});
type ThreadComposerProps = typeof ThreadComposerProps.Type;

/**
 * Where a thread's next message is written. The app draws it; this has its state, on its own so that typing does not
 * re-render the timeline or approval cards.
 *
 * ```
 * div column
 * └─ ComposerRoom
 * ```
 */
export const ThreadComposerNoDeps = Html.component({
  name: "ThreadComposer",
  props: ThreadComposerProps,
  model: ThreadComposerModel,
  message: ThreadComposerMessage,
  events: ThreadComposerEvents,
}).make({
  init: () => ({ draft: emptyDraft }),
  subscriptions: ({ props }) => [
    Subscription.make("composer", props.threadId, (threadId) =>
      composerActions(threadId).pipe(Stream.map((action) => ThreadComposerMessage.Acted({ action }))),
    ),
  ],
  update: {
    Acted: ($, { action }) => {
      const { threadId, status, connected, effort } = $.props;
      switch (action._tag) {
        case "Edited":
        case "UploadedFile":
        case "RemovedFile":
          return $.evolve({ draft: editDraft($.model.draft, action) });
        case "AddedFile":
          return $.evolve({ draft: editDraft($.model.draft, action) }).emit(ThreadComposerEvents.ClearedError());
        case "FailedUpload":
          return $.evolve({ draft: editDraft($.model.draft, action) }).emit(
            ThreadComposerEvents.Failed({ message: action.message }),
          );
        case "RejectedFiles":
          return $.emit(ThreadComposerEvents.Failed({ message: action.message }));
        case "Submitted": {
          const message = messageToSend($.model.draft);
          if (message === null || status !== "idle" || !connected) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SendTurn.make({ threadId, message }).pipe(
              Command.match({
                onSuccess: () => ThreadComposerMessage.SucceededSendTurn(),
                onFailure: (err) => ThreadComposerMessage.FailedSendTurn({ message: err.message }),
              }),
            ),
          );
        }
        case "Interrupted":
          if (status !== "running" || !connected) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            InterruptThread.make({ threadId }).pipe(
              Command.match({
                onSuccess: () => ThreadComposerMessage.SucceededInterrupt(),
                onFailure: (err) => ThreadComposerMessage.FailedInterrupt({ message: err.message }),
              }),
            ),
          );
        case "PickedModel":
          if (!connected || status === "running" || action.value === "") return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SetModel.make({ threadId, model: action.value }).pipe(
              Command.match({
                onSuccess: () => ThreadComposerMessage.SucceededSetModel(),
                onFailure: (err) => ThreadComposerMessage.FailedSetModel({ message: err.message }),
              }),
            ),
          );
        case "PickedEffort": {
          const picked = parseEffortLevel(action.value);
          if (!connected || status === "running" || picked === null || picked === effort) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SetEffort.make({ threadId, effort: picked }).pipe(
              Command.match({
                onSuccess: () => ThreadComposerMessage.SucceededSetEffort(),
                onFailure: (err) => ThreadComposerMessage.FailedSetEffort({ message: err.message }),
              }),
            ),
          );
        }
        // A thread keeps its provider.
        case "PickedProvider":
          return $.model;
      }
    },
    SucceededSendTurn: ($) => $.evolve({ draft: clearDraft($.model.draft) }),
    FailedSendTurn: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    SucceededInterrupt: ($) => $.model,
    FailedInterrupt: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    SucceededSetModel: ($) => $.model,
    FailedSetModel: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    SucceededSetEffort: ($) => $.model,
    FailedSetEffort: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
  },
  view: (h, { draft }) => {
    const { threadId, cwd, provider, status, connected } = h.props;
    return h.div.class("shrink-0", threadColumnClass).children(
      ComposerRoom(h, threadId, {
        variant: "reply",
        cwd,
        provider,
        draft,
        ...threadMenus(h.props, h.isRunning(SetModel) || h.isRunning(SetEffort)),
        connected,
        sending: h.isRunning(SendTurn),
        running: status === "running",
        interrupting: h.isRunning(InterruptThread),
      }),
    );
  },
});

/** The thread's model and, when it has levels, its effort. Neither changes during a turn, nor while one of them does. */
const threadMenus = (
  props: ThreadComposerProps,
  changing: boolean,
): { readonly model: ComposerMenu; readonly effort: ComposerMenu | null } => {
  const modelsLoading = props.modelsLoading === true;
  const visibleModels = visibleModelsForProvider(props.providerCatalog, props.agentSettings ?? defaultAgentSettings);
  const model = resolveThreadModelSelect(props.model, visibleModels, props.providerCatalog);
  const supportedEfforts = supportedEffortsForModel(props.model, props.providerCatalog);
  const effort = resolveEffortSelect(props.effort, supportedEfforts);
  const fixed = !props.connected || changing || props.status === "running";
  return {
    model: {
      value: model.value,
      options: model.options.map(({ id, name }) => ({ value: id, label: name })),
      disabled: fixed || (modelsLoading && visibleModels.length === 0),
    },
    effort:
      effort.options.length === 0
        ? null
        : {
            value: effort.value,
            options: [
              ...(effort.value === "" ? [{ value: "", label: "デフォルト" }] : []),
              ...effort.options.map((level) => ({ value: level, label: effortLabel(level) })),
            ],
            disabled: fixed || (modelsLoading && supportedEfforts.length === 0 && props.effort === null),
          },
  };
};
