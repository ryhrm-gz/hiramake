import { Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import {
  AgentSettings,
  COMPACT_COMMAND,
  ContextUsage,
  EffortLevel,
  isEffortLevel,
  ProjectRole,
  ProviderCatalogEntry,
  ProviderKind,
  UsageLine,
} from "@hiramake/protocol";
import {
  ComposerAction,
  ComposerAgent,
  ComposerDraft,
  type ComposerState,
  TerminalName,
  ThreadName,
} from "@hiramake/protocol/window";
import { AppLocale } from "../../services/AppLanguage";
import {
  type CommandError,
  InterruptThread,
  SendFollowUp,
  SendTurn,
  SetEffort,
  SetModel,
} from "../../services/Commands";
import { commentsFor, PassageComment } from "../../services/PassageComments";
import { tellWritten } from "../../services/WrittenDrafts";
import {
  resolveEffortSelect,
  resolveThreadModelSelect,
  supportedEffortsForModel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { SelectionComment } from "../comment/SelectionComment";
import { ComposerRoom } from "./ComposerRoom";
import {
  addComment,
  clearDraft,
  composerActions,
  editDraft,
  emptyDraft,
  isEmptyDraft,
  messageToSend,
} from "./lib/composerDraft";
import { composerEffort, composerModels } from "./lib/modelMenu";
import { threadsNamedIn } from "./lib/threadNames";
import { threadColumnClass, timelineId } from "./lib/styles";

const ThreadComposerModel = Schema.Struct({ draft: ComposerDraft });

export const ThreadComposerMessage = UiSchema.TaggedEnum({
  Acted: { action: ComposerAction },
  Commented: PassageComment.fields,
  SucceededSend: { text: Schema.String },
  SucceededChange: {},
  FailedAction: { message: Schema.String },
});
export type ThreadComposerMessage = typeof ThreadComposerMessage.Type;

export const ThreadComposerEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  /** With a comment, which may be to be sent at once: only a composer on the screen can do that. */
  Commented: {},
  ClearedError: {},
});

const failed = (err: CommandError) => ThreadComposerMessage.FailedAction({ message: err.message });

const settled = Command.match({ onSuccess: () => ThreadComposerMessage.SucceededChange(), onFailure: failed });

const ThreadComposerProps = Schema.Struct({
  threadId: Schema.String,
  cwd: Schema.String,
  provider: ProviderKind,
  /** When the running turn started; null while none runs. */
  turnStartedAt: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
  context: Schema.NullOr(ContextUsage),
  /** Where the thread is to stop before the user's plan is used up. */
  usageLines: Schema.Array(UsageLine),
  connected: Schema.Boolean,
  agentSettings: AgentSettings,
  providerCatalog: Schema.NullOr(ProviderCatalogEntry),
  modelsLoading: Schema.optional(Schema.Boolean),
  /** The models that a message can name. */
  mentionable: Schema.Array(ComposerAgent),
  /** The threads that the draft can name. */
  threads: Schema.optional(Schema.Array(ThreadName)),
  /** The terminals that the draft can name. */
  terminals: Schema.optional(Schema.Array(TerminalName)),
  /** What the thread is in its project. */
  role: Schema.optional(Schema.NullOr(ProjectRole)),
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
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ draft: emptyDraft }),
  subscriptions: ({ props, model }) => [
    Subscription.make("composer", props.threadId, (threadId) =>
      composerActions(threadId).pipe(Stream.map((action) => ThreadComposerMessage.Acted({ action }))),
    ),
    Subscription.make("comments", props.threadId, (threadId) =>
      commentsFor(threadId).pipe(Stream.map((comment) => ThreadComposerMessage.Commented(comment))),
    ),
    !isEmptyDraft(model.draft) && Subscription.make("written", props.threadId, tellWritten),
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
          const sent = Command.match({
            onSuccess: () => ThreadComposerMessage.SucceededSend({ text: message.text }),
            onFailure: failed,
          });
          const next = $.emit(ThreadComposerEvents.ClearedError());
          return running
            ? next.run(SendFollowUp.make({ threadId, message, followUp: action.followUp }).pipe(sent))
            : next.run(SendTurn.make({ threadId, message }).pipe(sent));
        }
        case "Interrupted":
          if (!running || !connected) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(InterruptThread.make({ threadId }).pipe(settled));
        case "PickedModel":
          // A thread keeps its provider.
          if (action.provider !== $.props.provider) return $.model;
          if (!connected || running || action.value === "") return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SetModel.make({ threadId, model: action.value }).pipe(settled),
          );
        case "PickedEffort": {
          const picked = action.value;
          if (!connected || running || !isEffortLevel(picked) || picked === effort) return $.model;
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SetEffort.make({ threadId, effort: picked }).pipe(settled),
          );
        }
        case "ClickedCompact":
          if (!connected || running) return $.model;
          // The draft stays as it is.
          return $.emit(ThreadComposerEvents.ClearedError()).run(
            SendTurn.make({ threadId, message: { text: COMPACT_COMMAND } }).pipe(settled),
          );
      }
    },
    // The app sends it, as it knows what becomes of a message during a turn.
    Commented: ($, comment) =>
      $.evolve({ draft: addComment($.model.draft, comment) }).emit(ThreadComposerEvents.Commented()),
    SucceededSend: ($, { text }) => $.evolve({ draft: clearDraft($.model.draft, text) }),
    SucceededChange: ($) => $.model,
    FailedAction: ($, { message }) => $.emit(ThreadComposerEvents.Failed({ message })),
  },
  view: (h, { draft }) => {
    const { threadId, cwd, provider, turnStartedAt, context, usageLines, connected, mentionable } = h.props;
    return h.div.class("shrink-0", threadColumnClass).children(
      SelectionComment(h, {
        props: { source: { _tag: "Area", id: timelineId(threadId) }, composer: threadId },
        onEmit: { Commented: (comment) => ThreadComposerMessage.Commented(comment) },
      }),
      ComposerRoom(h, threadId, {
        variant: "reply",
        role: h.props.role ?? null,
        cwd,
        provider,
        draft,
        ...threadModel(h.props, h.isRunning(SetModel) || h.isRunning(SetEffort), h.reads.lang),
        mentionable,
        threads: threadsNamedIn(draft.text, h.props.threads ?? []),
        terminals: h.props.terminals ?? [],
        context,
        usageLines,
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
  language?: Language,
): Pick<ComposerState, "model" | "agents" | "effort" | "modelFixed"> => {
  const { provider, providerCatalog } = props;
  const visibleModels = visibleModelsForProvider(providerCatalog, props.agentSettings);
  const model = resolveThreadModelSelect(props.model, visibleModels, providerCatalog, language);
  const effort = resolveEffortSelect(props.effort, supportedEffortsForModel(props.model, providerCatalog));
  return {
    model: model.value,
    agents: [{ provider, models: composerModels(model.options, providerCatalog) }],
    effort: composerEffort(effort, effort.value === "", language),
    modelFixed:
      !props.connected ||
      changing ||
      props.turnStartedAt !== null ||
      (props.modelsLoading === true && visibleModels.length === 0),
  };
};
