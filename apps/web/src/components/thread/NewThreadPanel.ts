import { Layer, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AgentSettingsMap, GitAction, MessageInput, ProviderCatalogEntry, ProviderKind } from "@hiramake/protocol";
import { ComposerAction, ComposerDraft, TerminalName, ThreadName } from "@hiramake/protocol/window";
import { AppLocale, t } from "../../services/AppLanguage";
import { HiramakeClient } from "../../services/HiramakeClient";
import { CreateWorktree, StartGitAction, StartThread } from "../../services/Commands";
import { commentsFor, PassageComment } from "../../services/PassageComments";
import { tellWritten } from "../../services/WrittenDrafts";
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
import { mentionableModels, modelsToStart, resolvePicked } from "./lib/modelMenu";
import { threadsNamedIn } from "./lib/threadNames";
import { ErrorAlert } from "./ErrorAlert";
import { NewThreadTarget, NewThreadTargetPicker } from "./NewThreadTargetPicker";
import { ThreadFooter } from "./ThreadFooter";
import { newThreadColumnClass, THREAD_PANE, threadPaneClass } from "./lib/styles";

export const NewThreadPanelMessage = UiSchema.TaggedEnum({
  Acted: { action: ComposerAction },
  Commented: PassageComment.fields,
  DismissedError: {},
  /** Worktree created for this send; `message` is what was submitted so later draft edits do not alter it. */
  SucceededCreateWorktree: { repositoryCwd: Schema.String, path: Schema.String, message: MessageInput },
  /** `text`: what the thread was started with. */
  SucceededStartThread: { threadId: Schema.String, path: Schema.String, text: Schema.String },
  FailedStartThread: { message: Schema.String },
  RequestedGitAction: { action: GitAction },
  SucceededStartGitAction: { threadId: Schema.String },
  FailedStartGitAction: { message: Schema.String },
  PickedRepository: { cwd: Schema.String },
  PickedWorktree: { path: Schema.NullOr(Schema.String) },
  ClickedAddRepository: {},
});

export const NewThreadPanelEvents = UiSchema.TaggedEnum({
  /** `path`: the worktree folder where the thread was started. `draftLeft`: something is written here still. */
  Started: { threadId: Schema.String, path: Schema.String, draftLeft: Schema.Boolean },
  FailedGitAction: {},
  PickedRepository: { cwd: Schema.String },
  PickedWorktree: { path: Schema.NullOr(Schema.String) },
  ClickedAddRepository: {},
});

const NewThreadPanelModel = Schema.Struct({
  provider: ProviderKind,
  model: Schema.String,
  effort: Schema.String,
  effortTouched: Schema.Boolean,
  draft: ComposerDraft,
  /** Worktree already created by a previous send attempt whose `StartThread` failed; reused on retry. */
  createdWorktree: Schema.NullOr(Schema.Struct({ repositoryCwd: Schema.String, path: Schema.String })),
  /** A thread is on its way. */
  starting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
type NewThreadPanelModel = typeof NewThreadPanelModel.Type;

const NewThreadPanelProps = Schema.Struct({
  /** The tab's, which its composer has too. */
  id: Schema.String,
  /** Folder the thread runs in: a repository folder or one of its worktrees. */
  cwd: Schema.String,
  /** The user's home folder, shown as `~`. */
  homeDir: Schema.optional(Schema.NullOr(Schema.String)),
  /** The branch the server last reported for it. */
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  /** A model is making another name for the branch. */
  branchNaming: Schema.optional(Schema.Boolean),
  connected: Schema.Boolean,
  /** A git action to start a thread for, with the model that is picked here. */
  gitAction: Schema.optional(Schema.NullOr(GitAction)),
  agentsSettings: AgentSettingsMap,
  providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
  /** The agents whose models are being read. */
  modelsLoading: Schema.optional(Schema.Array(ProviderKind)),
  /** The threads that the draft can name. */
  threads: Schema.optional(Schema.Array(ThreadName)),
  /** The terminals that the draft can name. */
  terminals: Schema.optional(Schema.Array(TerminalName)),
  /** Present on the standalone New Thread screen to let the user pick repository and worktree. */
  target: Schema.optional(Schema.NullOr(NewThreadTarget)),
});
type NewThreadPanelProps = typeof NewThreadPanelProps.Type;

/**
 * ```
 * section panel
 * └─ div column (centered in the window's height)
 *    ├─ ErrorAlert (while there is an error)
 *    └─ div
 *       ├─ ComposerRoom
 *       └─ ThreadFooter
 * ```
 */
export const NewThreadPanelNoDeps = Html.component({
  name: "NewThreadPanel",
  props: NewThreadPanelProps,
  model: NewThreadPanelModel,
  message: NewThreadPanelMessage,
  events: NewThreadPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({
    provider: "claude" as const,
    model: "",
    effort: "",
    effortTouched: false,
    draft: emptyDraft,
    createdWorktree: null,
    starting: false,
    error: null,
  }),
  onPropsChange: ({ gitAction = null }, previous) =>
    gitAction !== null && gitAction !== (previous.gitAction ?? null)
      ? NewThreadPanelMessage.RequestedGitAction({ action: gitAction })
      : undefined,
  subscriptions: ({ props, model }) => [
    Subscription.make("composer", props.id, (id) =>
      composerActions(id).pipe(Stream.map((action) => NewThreadPanelMessage.Acted({ action }))),
    ),
    Subscription.make("comments", props.id, (id) =>
      commentsFor(id).pipe(Stream.map((comment) => NewThreadPanelMessage.Commented(comment))),
    ),
    !isEmptyDraft(model.draft) && Subscription.make("written", props.id, tellWritten),
  ],
  update: {
    Acted: ($, { action }) => {
      switch (action._tag) {
        case "Edited":
        case "UploadedFile":
        case "RemovedFile":
          return $.evolve({ draft: editDraft($.model.draft, action) });
        case "AddedFile":
          return $.evolve({ draft: editDraft($.model.draft, action), error: null });
        case "FailedUpload":
          return $.evolve({ draft: editDraft($.model.draft, action), error: action.message });
        case "RejectedFiles":
          return $.evolve({ error: action.message });
        case "PickedModel":
          if (action.provider === $.model.provider) return $.evolve({ model: action.value });
          return $.evolve({ provider: action.provider, model: action.value, effort: "", effortTouched: false });
        case "PickedEffort":
          return $.evolve({ effort: action.value, effortTouched: true });
        case "Submitted": {
          const message = messageToSend($.model.draft);
          if (message === null || !$.props.connected || $.model.starting) return $.model;
          const target = $.props.target ?? null;
          const reused =
            target !== null &&
            target.worktreePath === null &&
            $.model.createdWorktree !== null &&
            $.model.createdWorktree.repositoryCwd === target.repositoryCwd
              ? $.model.createdWorktree.path
              : null;
          if (target !== null && target.worktreePath === null && reused === null) {
            return $.evolve({ starting: true, error: null }).run(
              CreateWorktree.make({ repositoryCwd: target.repositoryCwd }).pipe(
                Command.match({
                  onSuccess: ({ path }) =>
                    NewThreadPanelMessage.SucceededCreateWorktree({
                      repositoryCwd: target.repositoryCwd,
                      path,
                      message,
                    }),
                  onFailure: (err) => NewThreadPanelMessage.FailedStartThread({ message: err.message }),
                }),
              ),
            );
          }
          const cwd = reused ?? target?.worktreePath ?? $.props.cwd;
          return $.evolve({ starting: true, error: null }).run(
            StartThread.make({
              ...modelToStart($.props, $.model),
              cwd,
              initialMessage: message,
            }).pipe(
              Command.match({
                onSuccess: ({ threadId }) =>
                  NewThreadPanelMessage.SucceededStartThread({ threadId, path: cwd, text: message.text }),
                onFailure: (err) => NewThreadPanelMessage.FailedStartThread({ message: err.message }),
              }),
            ),
          );
        }
        // No turn runs yet, and nothing was said.
        case "Interrupted":
        case "ClickedCompact":
          return $.model;
      }
    },
    Commented: ($, comment) => $.evolve({ draft: addComment($.model.draft, comment) }),
    DismissedError: ($) => $.evolve({ error: null }),
    SucceededCreateWorktree: ($, { repositoryCwd, path, message }) =>
      $.evolve({ createdWorktree: { repositoryCwd, path } }).run(
        StartThread.make({
          ...modelToStart($.props, $.model),
          cwd: path,
          initialMessage: message,
        }).pipe(
          Command.match({
            onSuccess: ({ threadId }) =>
              NewThreadPanelMessage.SucceededStartThread({ threadId, path, text: message.text }),
            onFailure: (err) => NewThreadPanelMessage.FailedStartThread({ message: err.message }),
          }),
        ),
      ),
    SucceededStartThread: ($, { threadId, path, text }) => {
      const draft = clearDraft($.model.draft, text);
      return $.evolve({ draft, createdWorktree: null, starting: false, error: null }).emit(
        NewThreadPanelEvents.Started({ threadId, path, draftLeft: !isEmptyDraft(draft) }),
      );
    },
    FailedStartThread: ($, { message }) => $.evolve({ starting: false, error: message }),
    PickedRepository: ($, { cwd }) =>
      $.evolve({ createdWorktree: null }).emit(NewThreadPanelEvents.PickedRepository({ cwd })),
    PickedWorktree: ($, { path }) =>
      $.evolve({ createdWorktree: null }).emit(NewThreadPanelEvents.PickedWorktree({ path })),
    ClickedAddRepository: ($) => $.emit(NewThreadPanelEvents.ClickedAddRepository()),
    RequestedGitAction: ($, { action }) => {
      // The thread that starts already takes this tab, and is the one to ask.
      if ($.model.starting) return $.emit(NewThreadPanelEvents.FailedGitAction());
      return $.evolve({ starting: true, error: null }).run(
        StartGitAction.make({ ...modelToStart($.props, $.model), path: $.props.cwd, action }).pipe(
          Command.match({
            onSuccess: ({ threadId }) => NewThreadPanelMessage.SucceededStartGitAction({ threadId }),
            onFailure: (err) => NewThreadPanelMessage.FailedStartGitAction({ message: err.message }),
          }),
        ),
      );
    },
    SucceededStartGitAction: ($, { threadId }) =>
      $.evolve({ starting: false }).emit(
        NewThreadPanelEvents.Started({ threadId, path: $.props.cwd, draftLeft: !isEmptyDraft($.model.draft) }),
      ),
    FailedStartGitAction: ($, { message }) =>
      $.evolve({ starting: false, error: message }).emit(NewThreadPanelEvents.FailedGitAction()),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const { id, cwd, connected } = h.props;
    return (
      h.section
        .attrs({ "aria-label": t(lang)("common.newThread"), [THREAD_PANE]: "" })
        // As much room below as the pane's tabs take above, so that the column is in the middle of the pane.
        .class("flex-1 min-h-0 overflow-y-auto flex flex-col pb-(--pane-head) bg-bg", threadPaneClass)
        .children(
          h.div.class(newThreadColumnClass, "py-6 flex flex-col gap-2").children(
            model.error !== null && ErrorAlert(h, model.error, NewThreadPanelMessage.DismissedError(), lang),
            // Keyed as the room itself is, for the alert that comes and goes before it.
            h.div.key("composer").children(
              ComposerRoom(h, id, {
                variant: "start",
                role: null,
                cwd,
                draft: model.draft,
                ...modelsToStart(h.props, model, lang),
                modelFixed: model.starting,
                mentionable: mentionableModels(h.props.agentsSettings, h.props.providerCatalog),
                threads: threadsNamedIn(model.draft.text, h.props.threads ?? []),
                terminals: h.props.terminals ?? [],
                context: null,
                usageLines: [],
                connected,
                sending: model.starting,
                turnStartedAt: null,
                interrupting: false,
              }),
              ThreadFooter(h, {
                ...h.props,
                composer: id,
                path: cwd,
                left:
                  h.props.target != null
                    ? NewThreadTargetPicker(h, {
                        key: "target",
                        props: { target: h.props.target, disabled: model.starting || !connected },
                        onEmit: {
                          PickedRepository: ({ cwd }) => NewThreadPanelMessage.PickedRepository({ cwd }),
                          PickedWorktree: ({ path }) => NewThreadPanelMessage.PickedWorktree({ path }),
                          ClickedAddRepository: () => NewThreadPanelMessage.ClickedAddRepository(),
                        },
                      })
                    : undefined,
              }),
            ),
          ),
        )
    );
  },
});

/** What a Command starts a thread with. Null leaves it to the server. */
const modelToStart = (props: NewThreadPanelProps, state: NewThreadPanelModel) => {
  const { agentSettings, model, effort } = resolvePicked(props, state);
  const isExplicit = effort.value !== "" && (state.effortTouched || agentSettings.defaultEffort !== null);
  return {
    provider: state.provider,
    model: model === "" ? null : model,
    effort: isExplicit ? effort.value : null,
  };
};

export const NewThreadPanel = NewThreadPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(CreateWorktree.layer, StartThread.layer, StartGitAction.layer).pipe(
      Layer.provide(HiramakeClient.layer),
    ),
  ),
);
