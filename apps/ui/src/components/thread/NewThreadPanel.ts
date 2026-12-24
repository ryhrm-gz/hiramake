import { Layer, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AgentSettingsMap, defaultSettings, ProviderCatalogEntry, ProviderKind } from "@hiramake/protocol";
import { ComposerAction, ComposerDraft, type ComposerMenu } from "@hiramake/protocol/window";
import { HiramakeClient } from "../../services/HiramakeClient";
import { StartThread } from "../../services/Commands";
import {
  catalogForProvider,
  effortLabel,
  resolveNewThreadEffort,
  resolveNewThreadModel,
  tildePath,
  visibleModelsForProvider,
} from "../../state/WorkspaceState";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { ComposerRoom } from "./ComposerRoom";
import { clearDraft, composerActions, editDraft, emptyDraft, messageToSend } from "./lib/composerDraft";
import { newThreadColumnClass, threadAlertClass, threadPaneClass } from "./lib/styles";
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };

const FolderIcon = defineIcon(folderSvg, { size: 14 });

export const NewThreadPanelMessage = UiSchema.TaggedEnum({
  Acted: { action: ComposerAction },
  DismissedError: {},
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
  draft: ComposerDraft,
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
  title: Schema.String,
  connected: Schema.Boolean,
  agentsSettings: Schema.optional(AgentSettingsMap),
  providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
  modelsLoading: Schema.optional(Schema.Boolean),
});
type NewThreadPanelProps = typeof NewThreadPanelProps.Type;

/**
 * ```
 * section panel
 * └─ div column (centered in the pane)
 *    ├─ NewThreadAlert (while there is an error)
 *    ├─ NewThreadContext
 *    └─ ComposerRoom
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
    error: null,
  }),
  subscriptions: ({ props }) => [
    Subscription.make("composer", props.id, (id) =>
      composerActions(id).pipe(Stream.map((action) => NewThreadPanelMessage.Acted({ action }))),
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
        case "PickedProvider":
          return $.evolve({ provider: action.provider, model: "", effort: "", effortTouched: false });
        case "PickedModel":
          return $.evolve({ model: action.value });
        case "PickedEffort":
          return $.evolve({ effort: action.value, effortTouched: true });
        case "Submitted": {
          const message = messageToSend($.model.draft);
          if (message === null || !$.props.connected) return $.model;
          const { agentSettings, model, effort } = resolveChoice($.props, $.model);
          const explicitEffort =
            effort.value !== "" && ($.model.effortTouched || agentSettings.defaultEffort !== null)
              ? effort.value
              : null;
          return $.evolve({ error: null }).run(
            StartThread.make({
              provider: $.model.provider,
              cwd: $.props.cwd,
              model: model === "" ? null : model,
              effort: explicitEffort,
              initialMessage: message,
            }).pipe(
              Command.match({
                onSuccess: ({ threadId }) => NewThreadPanelMessage.SucceededStartThread({ threadId }),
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
    DismissedError: ($) => $.evolve({ error: null }),
    SucceededStartThread: ($, { threadId }) =>
      $.evolve({ draft: clearDraft($.model.draft), error: null }).emit(NewThreadPanelEvents.Started({ threadId })),
    FailedStartThread: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const { id, cwd, connected } = h.props;
    const sending = h.isRunning(StartThread);
    return h.section.class("flex-1 min-h-0 overflow-y-auto flex flex-col bg-bg", threadPaneClass).children(
      h.div.class(newThreadColumnClass, "py-6 flex flex-col gap-2").children(
        model.error !== null && NewThreadAlert(h, model.error),
        NewThreadContext(h, h.props),
        ComposerRoom(h, id, {
          variant: "start",
          cwd,
          provider: model.provider,
          draft: model.draft,
          ...newThreadMenus(h.props, model, sending),
          connected,
          sending,
          running: false,
          interrupting: false,
        }),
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
    visibleModels,
    model,
    effort: resolveNewThreadEffort(effort, model, catalog, agentSettings.defaultEffort),
  };
};

/** The provider's models and, when the one picked has levels, the efforts. */
const newThreadMenus = (
  props: NewThreadPanelProps,
  state: NewThreadPanelModel,
  sending: boolean,
): { readonly model: ComposerMenu; readonly effort: ComposerMenu | null } => {
  const { agentSettings, catalog, visibleModels, model, effort } = resolveChoice(props, state);
  const modelsLoading = props.modelsLoading === true;
  const hasDefaultEffort = agentSettings.defaultEffort !== null || catalog?.defaultEffort != null;
  return {
    model: {
      value: model,
      options:
        visibleModels.length === 0
          ? [{ value: "", label: modelsLoading ? "読み込み中…" : "デフォルト" }]
          : visibleModels.map(({ id, name }) => ({ value: id, label: name })),
      disabled: sending || (modelsLoading && visibleModels.length === 0),
    },
    effort:
      effort.options.length === 0
        ? null
        : {
            value: effort.value,
            options: [
              ...(hasDefaultEffort ? [] : [{ value: "", label: "デフォルト" }]),
              ...effort.options.map((level) => ({ value: level, label: effortLabel(level) })),
            ],
            disabled: sending,
          },
  };
};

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

export const NewThreadPanel = NewThreadPanelNoDeps.pipe(
  Component.provide(StartThread.layer.pipe(Layer.provide(HiramakeClient.layer))),
);
