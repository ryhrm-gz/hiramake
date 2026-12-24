import { Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  AgentSettings,
  defaultAgentSettings,
  EffortLevel,
  ProviderCatalogEntry,
  ProviderKind,
} from "@hiramake/protocol";
import { ComposerAction, ComposerDraft, type ComposerState } from "@hiramake/protocol/window";
import { type CommandError, InterruptThread, SendFollowUp, SendTurn, SetEffort, SetModel } from "../../services/Commands";
import { commentsFor, PassageComment } from "../../services/PassageComments";
import {
  parseEffortLevel,
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { SelectionComment } from "../comment/SelectionComment";
import { ComposerRoom } from "./ComposerRoom";
import { addComment, clearDraft, composerActions, editDraft, emptyDraft, messageToSend } from "./lib/composerDraft";
import { composerEffort, composerModels } from "./lib/modelMenu";
import { threadColumnClass, TIMELINE_ID } from "./lib/styles";

export const ThreadComposerModel = Schema.Struct({ draft: ComposerDraft });
export type ThreadComposerModel = typeof ThreadComposerModel.Type;

export const ThreadComposerMessage = UiSchema.TaggedEnum({
  Acted: { action: ComposerAction },
  Commented: PassageComment.fields,
  SucceededSend: { text: Schema.String },
  FailedSend: { message: Schema.String },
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
  /** When the running turn started; null while none runs. */
  turnStartedAt: Schema.NullOr(Schema.String),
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
 * ├─ SelectionComment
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
    Subscription.make("comments", props.threadId, (threadId) =>
      commentsFor(threadId).pipe(Stream.map((comment) => ThreadComposerMessage.Commented(comment))),
    ),
  ],
  update: {
    Acted: ($, { action }) => {
      const { threadId, connected, effort } = $.props;
      const running = $.props.turnStartedAt !== null;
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
          if (message === null || !connected) return $.model;
          const settled = Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSend({ text: message.text }),
            onFailure: (err: CommandError) => ThreadComposerMessage.FailedSend({ message: err.message }),
          });
          const next = $.emit(ThreadComposerEvents.ClearedError());
          return running
            ? next.run(SendFollowUp.make({ threadId, message, followUp: action.followUp }).pipe(settled))
            : next.run(SendTurn.make({ threadId, message }).pipe(settled));
        }
        case "Interrupted":
          if (!running || !connected) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            InterruptThread.make({ threadId }).pipe(
              Command.match({
                onSuccess: () => ThreadComposerMessage.SucceededInterrupt(),
                onFailure: (err) => ThreadComposerMessage.FailedInterrupt({ message: err.message }),
              }),
            ),
          );
        case "PickedModel":
          // A thread keeps its provider.
          if (action.provider !== $.props.provider) return $.model;
          if (!connected || running || action.value === "") return $.model;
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
          if (!connected || running || picked === null || picked === effort) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SetEffort.make({ threadId, effort: picked }).pipe(
              Command.match({
                onSuccess: () => ThreadComposerMessage.SucceededSetEffort(),
                onFailure: (err) => ThreadComposerMessage.FailedSetEffort({ message: err.message }),
              }),
            ),
          );
        }
      }
    },
    // The app sends it, as it knows what becomes of a message during a turn.
    Commented: ($, comment) => $.evolve({ draft: addComment($.model.draft, comment) }),
    SucceededSend: ($, { text }) => $.evolve({ draft: clearDraft($.model.draft, text) }),
    FailedSend: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    SucceededInterrupt: ($) => $.model,
    FailedInterrupt: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    SucceededSetModel: ($) => $.model,
    FailedSetModel: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
    SucceededSetEffort: ($) => $.model,
    FailedSetEffort: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
  },
  view: (h, { draft }) => {
    const { threadId, cwd, provider, turnStartedAt, connected } = h.props;
    return h.div.class("shrink-0", threadColumnClass).children(
      SelectionComment(h, {
        props: { area: TIMELINE_ID },
        onEmit: { Commented: (comment) => ThreadComposerMessage.Commented(comment) },
      }),
      ComposerRoom(h, threadId, {
        variant: "reply",
        cwd,
        provider,
        draft,
        ...threadModel(h.props, h.isRunning(SetModel) || h.isRunning(SetEffort)),
        connected,
        sending: h.isRunning(SendTurn) || h.isRunning(SendFollowUp),
        turnStartedAt,
        interrupting: h.isRunning(InterruptThread),
      }),
    );
  },
});

/** The thread's model and, when it has levels, its effort. Neither changes during a turn, nor while one of them does. */
const threadModel = (
  props: ThreadComposerProps,
  changing: boolean,
): Pick<ComposerState, "model" | "agents" | "effort" | "modelFixed"> => {
  const { provider, providerCatalog } = props;
  const visibleModels = visibleModelsForProvider(providerCatalog, props.agentSettings ?? defaultAgentSettings);
  const model = resolveThreadModelSelect(props.model, visibleModels, providerCatalog);
  const effort = resolveEffortSelect(props.effort, supportedEffortsForModel(props.model, providerCatalog));
  return {
    model: model.value,
    agents: [{ provider, models: composerModels(model.options, providerCatalog) }],
    effort: composerEffort(effort, effort.value === ""),
    modelFixed:
      !props.connected ||
      changing ||
      props.turnStartedAt !== null ||
      (props.modelsLoading === true && visibleModels.length === 0),
  };
};
