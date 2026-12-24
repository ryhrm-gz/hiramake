import { Layer, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import {
  AgentSettingsMap,
  defaultSettings,
  GitAction,
  ProviderCatalogEntry,
  ProviderKind,
  ProviderKinds,
} from "@hiramake/protocol";
import { ComposerAction, ComposerDraft, type ComposerModel, type ComposerState } from "@hiramake/protocol/window";
import { HiramakeClient } from "../../services/HiramakeClient";
import { StartGitAction, StartThread } from "../../services/Commands";
import { commentsFor, PassageComment } from "../../services/PassageComments";
import {
  catalogForProvider,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { CloseIcon } from "../icon/glyphs";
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
import { ThreadFooter } from "./ThreadFooter";
import { newThreadColumnClass, threadAlertClass, threadPaneClass } from "./lib/styles";

export const NewThreadPanelMessage = UiSchema.TaggedEnum({
  Acted: { action: ComposerAction },
  Commented: PassageComment.fields,
  DismissedError: {},
  /** `text`: what the thread was started with. */
  SucceededStartThread: { threadId: Schema.String, text: Schema.String },
  FailedStartThread: { message: Schema.String },
  RequestedGitAction: { action: GitAction },
  SucceededStartGitAction: { threadId: Schema.String },
  FailedStartGitAction: { message: Schema.String },
});

export const NewThreadPanelEvents = UiSchema.TaggedEnum({
  /** `draftLeft`: something is written here still, which the thread was not started with. */
  Started: { threadId: Schema.String, draftLeft: Schema.Boolean },
  FailedGitAction: {},
});

type H = Html.H<typeof NewThreadPanelMessage.Type>;

const NewThreadPanelModel = Schema.Struct({
  provider: ProviderKind,
  model: Schema.String,
  effort: Schema.String,
  effortTouched: Schema.Boolean,
  draft: ComposerDraft,
  /** A thread is on its way. */
  starting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
type NewThreadPanelModel = typeof NewThreadPanelModel.Type;

const NewThreadPanelProps = Schema.Struct({
  /** The tab's, which its composer has too. */
  id: Schema.String,
  /** Folder the thread runs in: a project folder or one of its worktrees. */
  cwd: Schema.String,
  /** The user's home folder, shown as `~`. */
  homeDir: Schema.optional(Schema.NullOr(Schema.String)),
  /** The branch the server last reported for it. */
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  connected: Schema.Boolean,
  /** A git action to start a thread for, with the model that is picked here. */
  gitAction: Schema.optional(Schema.NullOr(GitAction)),
  agentsSettings: Schema.optional(AgentSettingsMap),
  providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
  modelsLoading: Schema.optional(Schema.Boolean),
});
type NewThreadPanelProps = typeof NewThreadPanelProps.Type;

/**
 * ```
 * section panel
 * └─ div column (centered in the window's height)
 *    ├─ NewThreadAlert (while there is an error)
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
}).make({
  init: () => ({
    provider: "claude" as const,
    model: "",
    effort: "",
    effortTouched: false,
    draft: emptyDraft,
    starting: false,
    error: null,
  }),
  onPropsChange: ({ gitAction = null }, previous) =>
    gitAction !== null && gitAction !== (previous.gitAction ?? null)
      ? NewThreadPanelMessage.RequestedGitAction({ action: gitAction })
      : undefined,
  subscriptions: ({ props }) => [
    Subscription.make("composer", props.id, (id) =>
      composerActions(id).pipe(Stream.map((action) => NewThreadPanelMessage.Acted({ action }))),
    ),
    Subscription.make("comments", props.id, (id) =>
      commentsFor(id).pipe(Stream.map((comment) => NewThreadPanelMessage.Commented(comment))),
    ),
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
          return $.evolve({ starting: true, error: null }).run(
            StartThread.make({
              ...modelToStart($.props, $.model),
              cwd: $.props.cwd,
              initialMessage: message,
            }).pipe(
              Command.match({
                onSuccess: ({ threadId }) =>
                  NewThreadPanelMessage.SucceededStartThread({ threadId, text: message.text }),
                onFailure: (err) => NewThreadPanelMessage.FailedStartThread({ message: err.message }),
              }),
            ),
          );
        }
        // No turn runs yet.
        case "Interrupted":
          return $.model;
      }
    },
    Commented: ($, comment) => $.evolve({ draft: addComment($.model.draft, comment) }),
    DismissedError: ($) => $.evolve({ error: null }),
    SucceededStartThread: ($, { threadId, text }) => {
      const draft = clearDraft($.model.draft, text);
      return $.evolve({ draft, starting: false, error: null }).emit(
        NewThreadPanelEvents.Started({ threadId, draftLeft: !isEmptyDraft(draft) }),
      );
    },
    FailedStartThread: ($, { message }) => $.evolve({ starting: false, error: message }),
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
        NewThreadPanelEvents.Started({ threadId, draftLeft: !isEmptyDraft($.model.draft) }),
      ),
    FailedStartGitAction: ($, { message }) =>
      $.evolve({ starting: false, error: message }).emit(NewThreadPanelEvents.FailedGitAction()),
  },
  view: (h, model) => {
    const { id, cwd, connected } = h.props;
    return h.section
      .attr("aria-label", "新しいスレッド")
      // As much room below as the toolbar takes above, so that the column is in the middle of the window.
      .class("flex-1 min-h-0 overflow-y-auto flex flex-col pb-(--toolbar-height) bg-bg", threadPaneClass)
      .children(
        h.div.class(newThreadColumnClass, "py-6 flex flex-col gap-2").children(
          model.error !== null && NewThreadAlert(h, model.error),
          // Keyed as the room itself is, for the alert that comes and goes before it.
          h.div.key("composer").children(
            ComposerRoom(h, id, {
              variant: "start",
              cwd,
              provider: model.provider,
              draft: model.draft,
              ...newThreadModel(h.props, model),
              connected,
              sending: model.starting,
              turnStartedAt: null,
              interrupting: false,
            }),
            ThreadFooter(h, { ...h.props, path: cwd }),
          ),
        ),
      );
  },
});

/** What the thread will run with: what is picked, or else the defaults of the settings and of the provider. */
const resolveChoice = (props: NewThreadPanelProps, { provider, model: picked, effort }: NewThreadPanelModel) => {
  const agentSettings = (props.agentsSettings ?? defaultSettings.agents)[provider];
  const catalog = catalogForProvider(props.providerCatalog, provider);
  const visibleModels = visibleModelsForProvider(catalog, agentSettings);
  const model = resolveNewThreadModel(picked, visibleModels, catalog, agentSettings.defaultModel);
  return {
    agentSettings,
    catalog,
    model,
    effort: resolveNewThreadEffort(effort, model, catalog, agentSettings.defaultEffort),
  };
};

/** What a Command starts a thread with. Null leaves it to the server. */
const modelToStart = (props: NewThreadPanelProps, state: NewThreadPanelModel) => {
  const { agentSettings, model, effort } = resolveChoice(props, state);
  const isExplicit = effort.value !== "" && (state.effortTouched || agentSettings.defaultEffort !== null);
  return {
    provider: state.provider,
    model: model === "" ? null : model,
    effort: isExplicit ? effort.value : null,
  };
};

/** Every provider's models and, when the one picked has levels, the efforts. */
const newThreadModel = (
  props: NewThreadPanelProps,
  state: NewThreadPanelModel,
): Pick<ComposerState, "model" | "agents" | "effort" | "modelFixed"> => {
  const { agentSettings, catalog, model, effort } = resolveChoice(props, state);
  return {
    model,
    agents: ProviderKinds.map((provider) => ({ provider, models: modelsOf(props, provider) })),
    effort: composerEffort(effort, agentSettings.defaultEffort === null && catalog?.defaultEffort == null),
    modelFixed: state.starting,
  };
};

/** The models to start a thread of `provider` with, or else what stands in for them. */
const modelsOf = (props: NewThreadPanelProps, provider: ProviderKind): ReadonlyArray<ComposerModel> => {
  const catalog = catalogForProvider(props.providerCatalog, provider);
  const visible = visibleModelsForProvider(catalog, (props.agentsSettings ?? defaultSettings.agents)[provider]);
  if (visible.length > 0) return composerModels(visible, catalog);
  return [{ value: "", label: props.modelsLoading === true ? "読み込み中…" : "デフォルト", resolved: null }];
};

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

export const NewThreadPanel = NewThreadPanelNoDeps.pipe(
  Component.provide(Layer.mergeAll(StartThread.layer, StartGitAction.layer).pipe(Layer.provide(HiramakeClient.layer))),
);
