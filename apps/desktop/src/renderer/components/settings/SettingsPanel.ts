import { Layer, Schema } from "effect";
import { Command, Component } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import {
  type AgentsSettingsPatch,
  type GitActionModelsPatch,
  type ModelChoice,
  ProjectState,
  ProviderCatalogEntry,
  Settings,
} from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import { UpdateProjectWorktreeSetup, UpdateSettings } from "../../services/Commands";
import { RefreshProviderModels } from "../../services/ProviderQueries";
import { Preferences } from "../../state/Preferences";
import { catalogForProvider } from "../../state/WorkspaceState";
import { AgentsSection } from "./AgentsSection";
import { GitActionsIntro, GitActionsSection } from "./GitActionsSection";
import { SettingsPanelEvents, SettingsPanelMessage, SettingsPanelModel } from "./lib/SettingsPanelModel";
import { PrimaryBranchSection } from "./PrimaryBranchSection";
import { AppearanceSection, GeneralSection } from "./PreferenceSections";
import { ProjectsSectionNoDeps } from "./ProjectsSection";
import { categoryLabel, SettingsNav } from "./SettingsNav";
import {
  BranchNamingSection,
  DeletingWorktreesSection,
  type SettingsSectionState,
  WorktreeFolderSection,
} from "./WorktreeSections";
import { settingsColumnClass } from "./lib/styles";

/** Saves the settings given on the server. */
const updateSettings = (patch: {
  readonly worktreeRoot?: string | null;
  readonly deleteThreadsWithWorktree?: boolean;
  readonly deleteBranchWithWorktree?: boolean;
  readonly pullPrimaryBranch?: boolean;
  readonly branchNaming?: ModelChoice | null;
  readonly gitActions?: GitActionModelsPatch;
  readonly agents?: AgentsSettingsPatch;
}) =>
  UpdateSettings.make(patch).pipe(
    Command.match({
      onSuccess: () => SettingsPanelMessage.SucceededUpdateSettings(),
      onFailure: (err) => SettingsPanelMessage.FailedUpdateSettings({ message: err.message }),
    }),
  );

const SettingsPanelDef = Html.component({
  name: "SettingsPanel",
  props: Schema.Struct({
    preferences: Preferences,
    /** The server's settings. While it isn't connected they can't be changed. */
    settings: Settings,
    /** Added projects, for per-project settings. */
    projects: Schema.optional(Schema.Array(ProjectState)),
    /** The user's home folder, shown as `~` in project paths. */
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
    connected: Schema.Boolean,
    providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
    modelsLoading: Schema.optional(Schema.Boolean),
    modelsError: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: SettingsPanelModel,
  message: SettingsPanelMessage,
  events: SettingsPanelEvents,
});

/** `AgentsSection`, with what the panel's queries and running Commands say about it. */
const agentsSection = SettingsPanelDef.fragment((h, saving: boolean) =>
  AgentsSection(h, {
    props: {
      agents: h.props.settings.agents,
      connected: h.props.connected,
      saving,
      refreshing: h.isRunning(RefreshProviderModels),
      ...(h.props.providerCatalog !== undefined ? { providerCatalog: h.props.providerCatalog } : {}),
      modelsLoading: h.props.modelsLoading === true,
      ...(h.props.modelsError !== undefined ? { modelsError: h.props.modelsError } : {}),
    },
    onEmit: {
      ClickedRefreshModels: () => SettingsPanelMessage.ClickedRefreshModels(),
      ChangedAgentPermissionMode: (payload) => SettingsPanelMessage.ChangedAgentPermissionMode(payload),
      ChangedAgentDefaultModel: (payload) => SettingsPanelMessage.ChangedAgentDefaultModel(payload),
      ChangedAgentDefaultEffort: (payload) => SettingsPanelMessage.ChangedAgentDefaultEffort(payload),
      ToggledAgentModel: (payload) => SettingsPanelMessage.ToggledAgentModel(payload),
      ClickedSelectAllAgentModels: (payload) => SettingsPanelMessage.ClickedSelectAllAgentModels(payload),
      ClickedClearAgentModels: (payload) => SettingsPanelMessage.ClickedClearAgentModels(payload),
    },
  }),
);

/** The shown category's settings. */
const categorySections = SettingsPanelDef.fragment((h, model: SettingsPanelModel) => {
  const state: SettingsSectionState = {
    settings: h.props.settings,
    connected: h.props.connected,
    saving: h.isRunning(UpdateSettings),
  };
  const models = { catalog: h.props.providerCatalog, loading: h.props.modelsLoading === true };
  switch (model.category) {
    case "general":
      return GeneralSection(h, h.props.preferences);
    case "appearance":
      return AppearanceSection(h, h.props.preferences);
    case "agents":
      return agentsSection(h, state.saving);
    case "git":
      return [GitActionsIntro(h), GitActionsSection(h, state, models), PrimaryBranchSection(h, state)];
    case "worktree":
      return [
        WorktreeFolderSection(h, state, model.draft),
        BranchNamingSection(h, state, models),
        DeletingWorktreesSection(h, state),
      ];
    case "projects":
      return ProjectsSectionNoDeps(h, {
        key: "projects-section",
        props: {
          projects: h.props.projects ?? [],
          ...(h.props.homeDir !== undefined ? { homeDir: h.props.homeDir } : {}),
          connected: h.props.connected,
        },
      });
  }
});

/**
 * ```
 * div panel
 * ├─ SettingsNav
 * └─ section category
 *    ├─ PanelHeader  the category, "Saved"
 *    └─ div body
 *       ├─ PanelNotice       why a save failed, or why nothing can be changed
 *       └─ categorySections
 * ```
 */
export const SettingsPanelNoDeps = SettingsPanelDef.make({
  init: ($) => ({ category: "general", draft: $.props.settings.worktreeRoot ?? "", error: null, saved: false }),
  onPropsChange: (props, previous) =>
    props.settings.worktreeRoot === previous.settings.worktreeRoot
      ? undefined
      : SettingsPanelMessage.ChangedWorktreeRoot({ worktreeRoot: props.settings.worktreeRoot }),
  update: {
    SelectedCategory: ($, { category }) => $.evolve({ category, error: null, saved: false }),
    ChangedTheme: ($, { theme }) =>
      $.emit(SettingsPanelEvents.ChangedPreferences({ preferences: { ...$.props.preferences, theme } })),
    ChangedSendKey: ($, { sendKey }) =>
      $.emit(SettingsPanelEvents.ChangedPreferences({ preferences: { ...$.props.preferences, sendKey } })),
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value, saved: false }),
    SubmittedSettings: ($) => {
      if (!$.props.connected) return $.model;
      const value = $.model.draft.trim();
      return $.evolve({ error: null, saved: false }).run(updateSettings({ worktreeRoot: value === "" ? null : value }));
    },
    ClickedUseDefault: ($) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ draft: "", error: null, saved: false }).run(updateSettings({ worktreeRoot: null }));
    },
    SucceededUpdateSettings: ($) => $.evolve({ saved: true }),
    FailedUpdateSettings: ($, { message }) => $.evolve({ error: message }),
    ChangedWorktreeRoot: ($, { worktreeRoot }) => $.evolve({ draft: worktreeRoot ?? "" }),
    // Applied right away; the switch shows the server's value once the update arrives.
    ToggledDeleteBranch: ($, { checked }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(updateSettings({ deleteBranchWithWorktree: checked }));
    },
    ToggledPullPrimaryBranch: ($, { checked }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(updateSettings({ pullPrimaryBranch: checked }));
    },
    ToggledDeleteThreads: ($, { checked }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(updateSettings({ deleteThreadsWithWorktree: checked }));
    },
    ChangedBranchNaming: ($, { branchNaming }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(updateSettings({ branchNaming }));
    },
    ChangedGitActionModel: ($, { action, model }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(updateSettings({ gitActions: { [action]: model } }));
    },
    ChangedAgentPermissionMode: ($, { provider, permissionMode }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(
        updateSettings({ agents: { [provider]: { permissionMode } } }),
      );
    },
    ChangedAgentDefaultModel: ($, { provider, model }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(
        updateSettings({ agents: { [provider]: { defaultModel: model } } }),
      );
    },
    ChangedAgentDefaultEffort: ($, { provider, effort }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(
        updateSettings({ agents: { [provider]: { defaultEffort: effort } } }),
      );
    },
    ToggledAgentModel: ($, { provider, modelId, checked }) => {
      if (!$.props.connected) return $.model;
      const catalogModels = catalogForProvider($.props.providerCatalog, provider)?.models ?? [];
      const catalogIds = catalogModels.map((m) => m.id);
      const agentSettings = $.props.settings.agents[provider];
      const currentVisible = agentSettings.visibleModels;
      const currentSet = new Set(currentVisible ?? catalogIds);
      if (checked) {
        currentSet.add(modelId);
      } else {
        currentSet.delete(modelId);
      }
      const nextList = catalogIds.length > 0 ? catalogIds.filter((id) => currentSet.has(id)) : Array.from(currentSet);
      const allSelected = catalogIds.length > 0 && catalogIds.every((id) => currentSet.has(id));
      const visibleModels = allSelected ? null : nextList;
      const clearsDefaultModel = agentSettings.defaultModel !== null && !currentSet.has(agentSettings.defaultModel);
      return $.evolve({ error: null, saved: false }).run(
        updateSettings({
          agents: {
            [provider]: {
              visibleModels,
              ...(clearsDefaultModel ? { defaultModel: null } : {}),
            },
          },
        }),
      );
    },
    ClickedSelectAllAgentModels: ($, { provider }) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null, saved: false }).run(
        updateSettings({ agents: { [provider]: { visibleModels: null } } }),
      );
    },
    ClickedClearAgentModels: ($, { provider }) => {
      if (!$.props.connected) return $.model;
      const clearsDefaultModel = $.props.settings.agents[provider].defaultModel !== null;
      return $.evolve({ error: null, saved: false }).run(
        updateSettings({
          agents: {
            [provider]: {
              visibleModels: [],
              ...(clearsDefaultModel ? { defaultModel: null } : {}),
            },
          },
        }),
      );
    },
    ClickedRefreshModels: ($) => {
      if (!$.props.connected) return $.model;
      return $.evolve({ error: null }).run(
        RefreshProviderModels.make().pipe(
          Command.match({
            onSuccess: () => SettingsPanelMessage.SucceededRefreshModels(),
            onFailure: (err) => SettingsPanelMessage.FailedRefreshModels({ message: err.message }),
          }),
        ),
      );
    },
    SucceededRefreshModels: ($) => $.model,
    FailedRefreshModels: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const onServer = model.category !== "general" && model.category !== "appearance";
    return h.div.class("flex-1 min-w-0 flex").children(
      SettingsNav(h, model.category),
      h.section
        .attr("aria-label", categoryLabel(model.category))
        .class("flex-1 min-w-0 flex flex-col")
        .children(
          PanelHeader(h, categoryLabel(model.category), model.saved && model.error === null),
          h.div
            .key(model.category)
            .class("flex-1 min-h-0 overflow-y-auto")
            .children(
              h.div
                .class("flex flex-col gap-7 pt-1 pb-8", settingsColumnClass)
                .children(
                  model.error !== null
                    ? PanelNotice(h, "alert", model.error)
                    : onServer &&
                        !h.props.connected &&
                        PanelNotice(h, "note", "サーバーに接続していないため、この設定は変更できません。"),
                  categorySections(h, model),
                ),
            ),
        ),
    );
  },
});

type H = HtmlNS.H<SettingsPanelMessage>;

/** `header`: the category's name, and whether its last change was saved. */
const PanelHeader = (h: H, title: string, saved: boolean) =>
  h.header
    .class("shrink-0 flex items-baseline gap-3 pt-11 pb-4", settingsColumnClass)
    .children(
      h.h2.class("px-2 text-lg font-medium").children(title),
      saved && h.p.attr("role", "status").class("text-xs text-tx-2").children("保存しました"),
    );

const PANEL_NOTICES = {
  alert: "py-2 px-3 rounded-lg bg-re-bg border border-re-ui text-re-tx text-xs",
  note: "py-2 px-3 rounded-lg bg-ye-bg border border-ye-ui text-ye-tx text-xs",
} as const;

/** `div`: a message above the settings. */
const PanelNotice = (h: H, role: keyof typeof PANEL_NOTICES, message: string) =>
  h.div.attr("role", role).class(PANEL_NOTICES[role]).children(message);

export const SettingsPanel = SettingsPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(UpdateSettings.layer, UpdateProjectWorktreeSetup.layer, RefreshProviderModels.layer).pipe(
      Layer.provide(HiramakeClient.layer),
    ),
  ),
);
