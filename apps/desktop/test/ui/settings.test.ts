import { expect, test } from "bun:test";
import { defaultSettings, type GitAction, GitActions, type Settings } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { Checkbox, Dialog } from "effect/ui/kit";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { AppNoDeps } from "../../src/renderer/components/app/App";
import { SidebarEvents, SidebarNoDeps } from "../../src/renderer/components/app/Sidebar";
import { WorktreeViewNoDeps } from "../../src/renderer/components/app/WorktreeView";
import { CommandError, UpdateProjectWorktreeSetup, UpdateSettings } from "../../src/renderer/services/Commands";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import { GIT_OPERATION_LABELS } from "../../src/renderer/components/git/lib/gitOperations";
import { NewThreadPanel } from "../../src/renderer/components/thread/NewThreadPanel";
import { providerLogos } from "../../src/renderer/components/icon/ProviderLogo";
import { SelectMenu } from "../../src/renderer/components/kit/SelectMenu";
import { RefreshProviderModels } from "../../src/renderer/services/ProviderQueries";
import { AgentsSection, AgentsSectionEvents } from "../../src/renderer/components/settings/AgentsSection";
import { ProjectSetupCardNoDeps } from "../../src/renderer/components/settings/ProjectsSection";
import { SettingsPanel, SettingsPanelNoDeps } from "../../src/renderer/components/settings/SettingsPanel";
import { SettingsPanelEvents } from "../../src/renderer/components/settings/lib/SettingsPanelModel";
import { SavePreferences } from "../../src/renderer/services/PreferencesStore";
import { defaultPreferences } from "../../src/renderer/state/Preferences";
import { makeProject, makeWorkspace } from "./lib/builders";
import {
  childProps,
  closeDialog,
  hasChild,
  nth,
  pick,
  selectValues,
  selectedValue,
  showing,
  toggled,
} from "./lib/scene";

test("App opens settings in a dialog over the worktree and closes them", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
    settings: { ...defaultSettings, worktreeRoot: "/Volumes/dev/wt" },
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(hasChild(s, SettingsPanel)).toBe(false);

    s.childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings())
      .expect(HtmlLocator.role("dialog", { name: "設定" }))
      .toExist();
    expect(childProps(s, SettingsPanel)).toMatchObject({
      preferences: defaultPreferences,
      settings: { worktreeRoot: "/Volumes/dev/wt" },
      connected: true,
    });
    // The worktree stays behind the dialog, and selected in the sidebar
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/Users/me/hiramake");
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(true);

    s.childEmit(Dialog, "settings", closeDialog);
    expect(hasChild(s, SettingsPanel)).toBe(false);
    expect(hasChild(s, WorktreeViewNoDeps)).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App starts with the saved preferences, saves changed ones, and passes the send key to composers", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { preferences: { theme: "dark", sendKey: "enter" } });
    // They can be changed before the server connects
    s.keepPending("workspace").keepPending("providerModels").childEmit(SidebarNoDeps, SidebarEvents.ClickedSettings());
    expect(childProps(s, SettingsPanel)).toMatchObject({
      preferences: { theme: "dark", sendKey: "enter" },
      connected: false,
    });

    const preferences = { theme: "light", sendKey: "mod-enter" } as const;
    s.childEmit(SettingsPanel, SettingsPanelEvents.ChangedPreferences({ preferences })).expectExact(SavePreferences);
    expect(s.pending[0]?.command.args).toEqual({ preferences });
    s.resolve(SavePreferences, Component.noop);
    expect(childProps(s, SettingsPanel).preferences).toEqual(preferences);

    s.loaded("workspace", workspace);
    const composerId = childProps(s, WorktreeViewNoDeps).activeKey!;
    expect(childProps(s, NewThreadPanel, composerId).sendKey).toBe("mod-enter");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel changes the theme and the send key, with or without the server", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: false,
    });
    const sendKey = HtmlLocator.role("combobox", { name: "送信キー" });
    const theme = HtmlLocator.role("combobox", { name: "テーマ" });

    s.expect(HtmlLocator.role("heading", { name: "一般" }))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "一般" }))
      .toHaveAttribute("aria-current", "page")
      .expect(sendKey)
      .toHaveText(showing("Cmd/Ctrl+Enter"))
      .expect(sendKey)
      .toBeDisabled(false);
    expect(selectValues(s, "send-key", "送信キー")).toEqual(["mod-enter", "enter"]);
    s.childEmit(SelectMenu, "send-key", pick("enter"))
      .emitted(SettingsPanelEvents.ChangedPreferences({ preferences: { theme: "system", sendKey: "enter" } }))

      .click(HtmlLocator.role("button", { name: "外観" }))
      .expect(HtmlLocator.role("heading", { name: "外観" }))
      .toExist()
      .expect(sendKey)
      .toBeAbsent()
      .expect(theme)
      .toHaveText(showing("システム"));
    expect(selectValues(s, "theme", "テーマ")).toEqual(["system", "light", "dark"]);
    s.childEmit(SelectMenu, "theme", pick("light"))
      .emitted(SettingsPanelEvents.ChangedPreferences({ preferences: { theme: "light", sendKey: "mod-enter" } }))

      // The server's settings wait for it
      .click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(HtmlLocator.role("note"))
      .toHaveText(/サーバーに接続していない/)
      .expect(HtmlLocator.role("switch", { name: /^Worktree のスレッドも削除する/ }))
      .toBeDisabled();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel saves a worktree folder, resets to the default, and follows server changes", () => {
  const settings = (overrides: Partial<Settings> = {}): Settings => ({
    ...defaultSettings,
    ...overrides,
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: settings(),
      connected: true,
    });
    const input = HtmlLocator.label("Worktree フォルダ");
    const save = HtmlLocator.role("button", { name: "保存" });
    const useDefault = HtmlLocator.role("button", { name: "デフォルトに戻す" });

    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(input)
      .toHaveValue("")
      .expect(input)
      .toHaveAttribute("placeholder", "~/hiramake")
      .expect(save)
      .toBeDisabled()
      .expect(useDefault)
      .toBeDisabled()
      .type(input, "relative")
      .click(save)
      .expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: "relative" });
    s.fail(UpdateSettings, new CommandError({ message: "Worktree フォルダは絶対パスで指定してください: relative" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/絶対パス/)
      .type(input, "~/code/worktrees")
      .click(save)
      .expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: "~/code/worktrees" });
    s.resolve(UpdateSettings, { settings: settings({ worktreeRoot: "/Users/me/code/worktrees" }), seq: 3 })
      .expect(HtmlLocator.role("status"))
      .toHaveText("保存しました")
      .props({
        preferences: defaultPreferences,
        settings: settings({ worktreeRoot: "/Users/me/code/worktrees" }),
        connected: true,
      })
      .expect(input)
      .toHaveValue("/Users/me/code/worktrees")
      .click(useDefault)
      .expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ worktreeRoot: null });
    s.resolve(UpdateSettings, { settings: settings(), seq: 4 })
      .props({ preferences: defaultPreferences, settings: settings(), connected: true })
      .expect(input)
      .toHaveValue("");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel toggles whether deleting a worktree deletes its threads", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt" },
      connected: true,
    });
    const toggle = HtmlLocator.role("switch", { name: /^Worktree のスレッドも削除する/ });

    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(toggle)
      .toBeChecked()
      .click(toggle)
      .expectExact(UpdateSettings);
    // Only the changed setting is sent; the folder draft is left alone
    expect(s.pending[0]?.command.args).toEqual({ deleteThreadsWithWorktree: false });
    s.resolve(UpdateSettings, {
      settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt", deleteThreadsWithWorktree: false },
      seq: 5,
    })
      .props({
        preferences: defaultPreferences,
        settings: { ...defaultSettings, worktreeRoot: "/Volumes/wt", deleteThreadsWithWorktree: false },
        connected: true,
      })
      .expect(toggle)
      .toBeChecked(false)
      .expect(HtmlLocator.label("Worktree フォルダ"))
      .toHaveValue("/Volumes/wt");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel sets the provider, model and effort that name branches", () => {
  const props = (branchNaming: Settings["branchNaming"], connected = true) => ({
    preferences: defaultPreferences,
    settings: { ...defaultSettings, branchNaming },
    connected,
    providerCatalog: sampleProviderCatalog,
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, props(null));
    const provider = "命名に使う Provider";
    const model = "命名に使う Model";
    const effort = "命名に使う Effort";
    const change = (key: string, value: string, branchNaming: Settings["branchNaming"]) => {
      s.childEmit(SelectMenu, key, pick(value)).expectExact(UpdateSettings);
      expect(s.pending[0]?.command.args).toEqual({ branchNaming });
      s.resolve(UpdateSettings, { settings: { ...defaultSettings, branchNaming }, seq: 5 }).props(props(branchNaming));
    };
    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(HtmlLocator.role("combobox", { name: provider }))
      .toHaveText(showing("スレッドと同じ"))
      .expect(HtmlLocator.role("combobox", { name: model }))
      .toBeAbsent()
      .expect(HtmlLocator.role("combobox", { name: effort }))
      .toBeAbsent();
    expect(selectValues(s, "branch-naming:provider", provider)).toEqual(["", "claude", "antigravity"]);

    const logo = Locator.tag("img").pipe(Locator.inside(HtmlLocator.role("combobox", { name: provider })));
    s.expect(logo).toBeAbsent();
    change("branch-naming:provider", "claude", { provider: "claude", model: null, effort: null });
    s.expect(logo).toHaveAttribute("src", providerLogos.claude.src);
    expect(selectValues(s, "branch-naming:model", model)).toEqual(["", "default", "opus", "sonnet", "haiku"]);
    // The default model's levels
    expect(selectValues(s, "branch-naming:effort", effort)).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
    change("branch-naming:effort", "max", { provider: "claude", model: null, effort: "max" });
    // Another model keeps the effort as far as it has it
    change("branch-naming:model", "sonnet", { provider: "claude", model: "sonnet", effort: "high" });
    expect(selectValues(s, "branch-naming:effort", effort)).toEqual(["", "low", "medium", "high"]);
    change("branch-naming:model", "haiku", { provider: "claude", model: "haiku", effort: null });
    s.expect(HtmlLocator.role("combobox", { name: effort })).toBeAbsent();
    // Another provider has neither
    change("branch-naming:provider", "antigravity", { provider: "antigravity", model: null, effort: null });

    // A model that is no longer offered still shows, and so does its effort
    s.props(props({ provider: "antigravity", model: "gone", effort: "low" }, false))
      .expect(HtmlLocator.role("combobox", { name: model }))
      .toHaveText(showing("gone"))
      .expect(HtmlLocator.role("combobox", { name: model }))
      .toBeDisabled()
      .expect(HtmlLocator.role("combobox", { name: effort }))
      .toHaveText(showing("Low"))
      .props(props({ provider: "antigravity", model: null, effort: null }));
    change("branch-naming:provider", "", null);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel sets the provider, model and effort of each git action", () => {
  const props = (gitActions: Settings["gitActions"]) => ({
    preferences: defaultPreferences,
    settings: { ...defaultSettings, gitActions },
    connected: true,
    providerCatalog: sampleProviderCatalog,
  });
  Effect.gen(function* () {
    let current = defaultSettings.gitActions;
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, props(current));
    const change = (action: GitAction, part: string, value: string, model: Settings["gitActions"][GitAction]) => {
      s.childEmit(SelectMenu, `git-action:${action}:${part}`, pick(value)).expectExact(UpdateSettings);
      expect(s.pending[0]?.command.args).toEqual({ gitActions: { [action]: model } });
      current = { ...current, [action]: model };
      s.resolve(UpdateSettings, { settings: { ...defaultSettings, gitActions: current }, seq: 5 }).props(
        props(current),
      );
    };
    s.click(HtmlLocator.role("button", { name: "Git 操作" }));
    for (const action of GitActions) {
      // No thread goes before an action, so there is always a provider
      expect(
        selectValues(s, `git-action:${action}:provider`, `「${GIT_OPERATION_LABELS[action]}」に使う Provider`),
      ).toEqual(["claude", "antigravity"]);
    }
    change("commit", "model", "sonnet", { provider: "claude", model: "sonnet", effort: null });
    change("commit", "effort", "low", { provider: "claude", model: "sonnet", effort: "low" });
    change("resolveConflicts", "provider", "antigravity", { provider: "antigravity", model: null, effort: null });
    expect(selectedValue(s, "git-action:commit:model", "「コミット」に使う Model")).toBe("sonnet");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel toggles whether deleting a worktree deletes its local branch", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
    });
    const toggle = HtmlLocator.role("switch", { name: /^Worktree のローカルブランチも削除する/ });
    s.click(HtmlLocator.role("button", { name: "Worktree" }))
      .expect(toggle)
      .toBeChecked()
      .click(toggle)
      .expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ deleteBranchWithWorktree: false });
    s.resolve(UpdateSettings, {
      settings: { ...defaultSettings, deleteBranchWithWorktree: false },
      seq: 6,
    })
      .props({
        preferences: defaultPreferences,
        settings: { ...defaultSettings, deleteBranchWithWorktree: false },
        connected: true,
      })
      .expect(toggle)
      .toBeChecked(false)
      .expect(HtmlLocator.role("switch", { name: /^Worktree のスレッドも削除する/ }))
      .toBeChecked();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel toggles whether the server pulls the primary branches", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
    });
    const toggle = HtmlLocator.role("switch", { name: /^リモートの変更を自動で取り込む/ });
    s.click(HtmlLocator.role("button", { name: "Git 操作" }))
      .expect(toggle)
      .toBeChecked()
      .click(toggle)
      .expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ pullPrimaryBranch: false });
    s.resolve(UpdateSettings, { settings: { ...defaultSettings, pullPrimaryBranch: false }, seq: 6 })
      .props({
        preferences: defaultPreferences,
        settings: { ...defaultSettings, pullPrimaryBranch: false },
        connected: true,
      })
      .expect(toggle)
      .toBeChecked(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel configures per-agent permission mode, default model/effort, visible models, and refreshes models", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    });

    s.click(HtmlLocator.role("button", { name: "エージェント" }));

    // Change Antigravity permission mode
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ChangedAgentPermissionMode({ provider: "antigravity", permissionMode: "auto" }),
    ).expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ agents: { antigravity: { permissionMode: "auto" } } });
    const afterMode: Settings = {
      ...defaultSettings,
      agents: {
        ...defaultSettings.agents,
        antigravity: { permissionMode: "auto", defaultModel: null, defaultEffort: null, visibleModels: null },
      },
    };
    s.resolve(UpdateSettings, { settings: afterMode, seq: 7 }).props({
      preferences: defaultPreferences,
      settings: afterMode,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    });
    expect(childProps(s, AgentsSection).agents.antigravity.permissionMode).toBe("auto");

    // Configure Claude default model and default effort
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ChangedAgentDefaultModel({ provider: "claude", model: "opus" }),
    ).expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { defaultModel: "opus" } } });
    const afterDefaultModel: Settings = {
      ...afterMode,
      agents: {
        ...afterMode.agents,
        claude: { permissionMode: "default", defaultModel: "opus", defaultEffort: null, visibleModels: null },
      },
    };
    s.resolve(UpdateSettings, { settings: afterDefaultModel, seq: 8 }).props({
      preferences: defaultPreferences,
      settings: afterDefaultModel,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    });
    expect(childProps(s, AgentsSection).agents.claude.defaultModel).toBe("opus");

    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ChangedAgentDefaultEffort({ provider: "claude", effort: "high" }),
    ).expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { defaultEffort: "high" } } });
    const afterDefaultEffort: Settings = {
      ...afterDefaultModel,
      agents: {
        ...afterDefaultModel.agents,
        claude: { permissionMode: "default", defaultModel: "opus", defaultEffort: "high", visibleModels: null },
      },
    };
    s.resolve(UpdateSettings, { settings: afterDefaultEffort, seq: 9 }).props({
      preferences: defaultPreferences,
      settings: afterDefaultEffort,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    });
    expect(childProps(s, AgentsSection).agents.claude.defaultEffort).toBe("high");

    // Unchecking the active defaultModel sends both visibleModels and defaultModel: null
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: false }),
    ).expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: ["default", "sonnet", "haiku"], defaultModel: null } },
    });
    const afterUncheck: Settings = {
      ...afterDefaultEffort,
      agents: {
        ...afterDefaultEffort.agents,
        claude: {
          permissionMode: "default",
          defaultModel: null,
          defaultEffort: "high",
          visibleModels: ["default", "sonnet", "haiku"],
        },
      },
    };
    s.resolve(UpdateSettings, { settings: afterUncheck, seq: 10 }).props({
      preferences: defaultPreferences,
      settings: afterUncheck,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    });

    // Re-checking the last missing model normalizes visibleModels back to null
    s.childEmit(
      AgentsSection,
      AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: true }),
    ).expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: null } },
    });
    s.resolve(UpdateSettings, { settings: afterDefaultEffort, seq: 11 }).props({
      preferences: defaultPreferences,
      settings: afterDefaultEffort,
      connected: true,
      providerCatalog: sampleProviderCatalog,
    });

    // Clear resets visibleModels: [] and clears defaultModel if one is active; Select all resets to null
    s.childEmit(AgentsSection, AgentsSectionEvents.ClickedClearAgentModels({ provider: "claude" })).expectExact(
      UpdateSettings,
    );
    expect(s.pending[0]?.command.args).toEqual({
      agents: { claude: { visibleModels: [], defaultModel: null } },
    });
    s.resolve(UpdateSettings, { settings: afterMode, seq: 12 })
      .childEmit(AgentsSection, AgentsSectionEvents.ClickedSelectAllAgentModels({ provider: "claude" }))
      .expectExact(UpdateSettings);
    expect(s.pending[0]?.command.args).toEqual({ agents: { claude: { visibleModels: null } } });
    s.resolve(UpdateSettings, { settings: afterMode, seq: 13 });

    // Refresh models triggers RefreshProviderModels
    s.childEmit(AgentsSection, AgentsSectionEvents.ClickedRefreshModels())
      .expectExact(RefreshProviderModels)
      .resolve(RefreshProviderModels, { providers: sampleProviderCatalog });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("AgentsSection renders per-agent selects, visible model checkboxes, loading, and error states", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AgentsSection, {
      agents: defaultSettings.agents,
      connected: true,
      saving: false,
      refreshing: false,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
    });

    const claudeRegion = HtmlLocator.role("region", { name: "Claude" });
    const agyRegion = HtmlLocator.role("region", { name: "Antigravity" });
    const agyPermSelect = HtmlLocator.role("combobox", { name: "権限モード" }).pipe(Locator.inside(agyRegion));
    const claudeDefaultModel = HtmlLocator.role("combobox", { name: "デフォルト Model" }).pipe(
      Locator.inside(claudeRegion),
    );
    const claudeDefaultEffort = HtmlLocator.role("combobox", { name: "デフォルト Effort" }).pipe(
      Locator.inside(claudeRegion),
    );

    // Antigravity omits dontAsk permission mode and max effort
    expect(selectValues(s, "antigravity:permission", "権限モード")).toEqual([
      "default",
      "acceptEdits",
      "auto",
      "plan",
      "bypassPermissions",
    ]);
    expect(selectValues(s, "claude:permission", "権限モード")).toEqual([
      "default",
      "acceptEdits",
      "auto",
      "plan",
      "dontAsk",
      "bypassPermissions",
    ]);
    expect(selectValues(s, "antigravity:default-effort", "デフォルト Effort")).toEqual([
      "",
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(selectValues(s, "claude:default-effort", "デフォルト Effort")).toEqual([
      "",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);

    s.childEmit(SelectMenu, "antigravity:permission", pick("auto"))
      .emitted(AgentsSectionEvents.ChangedAgentPermissionMode({ provider: "antigravity", permissionMode: "auto" }))
      .props({
        agents: {
          ...defaultSettings.agents,
          antigravity: { permissionMode: "auto", defaultModel: null, defaultEffort: null, visibleModels: null },
          claude: { permissionMode: "default", defaultModel: "opus", defaultEffort: "high", visibleModels: null },
        },
        connected: true,
        saving: false,
        refreshing: false,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(agyPermSelect)
      .toHaveText(showing("auto — モデルが自動判定"))
      .expect(claudeDefaultModel)
      .toHaveText(showing("Opus 5.5"))
      .expect(claudeDefaultEffort)
      .toHaveText(showing("High"));

    const opusCheckbox = HtmlLocator.role("checkbox", { name: /^Opus 5\.5/ }).pipe(Locator.inside(claudeRegion));
    s.expect(opusCheckbox)
      .toBeChecked()
      .childEmit(Checkbox, "claude:model:opus", toggled(false))
      .emitted(AgentsSectionEvents.ToggledAgentModel({ provider: "claude", modelId: "opus", checked: false }))
      .props({
        agents: {
          ...defaultSettings.agents,
          claude: { permissionMode: "default", defaultModel: null, defaultEffort: "high", visibleModels: [] },
        },
        connected: true,
        saving: false,
        refreshing: false,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(opusCheckbox)
      .toBeChecked(false)
      .expect(Locator.text("モデルが選択されていません — 入力欄ではエージェントのデフォルトが使用されます。"))
      .toExist()
      .click(nth(HtmlLocator.role("button", { name: "すべて選択" }), 0))
      .emitted(AgentsSectionEvents.ClickedSelectAllAgentModels({ provider: "claude" }))
      .click(HtmlLocator.role("button", { name: "モデル一覧を更新" }))
      .emitted(AgentsSectionEvents.ClickedRefreshModels());

    s.props({
      agents: defaultSettings.agents,
      connected: true,
      saving: false,
      refreshing: false,
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    })
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Failed to fetch models")
      .expect(HtmlLocator.role("button", { name: "モデル一覧を更新" }))
      .toBeDisabled()
      .expect(nth(Locator.text("利用可能なモデルを読み込み中…"), 0))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel shows loading and error states for provider models", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsPanelNoDeps, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      connected: true,
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    });
    s.click(HtmlLocator.role("button", { name: "エージェント" }));
    expect(childProps(s, AgentsSection)).toMatchObject({
      modelsLoading: true,
      modelsError: "Failed to fetch models",
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("SettingsPanel projects category lets each project edit and save its worktree setup", async () => {
  const savedCalls: Array<{ cwd: string; copyFiles: ReadonlyArray<string>; setupCommand: string }> = [];
  const projectA = makeProject("/Users/me/src/alpha", {
    worktreeSetup: { copyFiles: [".env"], setupCommand: "bun install" },
  });
  const projectB = makeProject("/Users/me/src/beta");

  const PanelTest = SettingsPanelNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        UpdateSettings.toLayer(() => Effect.die("unused")),
        RefreshProviderModels.toLayer(() => Effect.die("unused")),
        UpdateProjectWorktreeSetup.toLayer(({ cwd, worktreeSetup }) => {
          savedCalls.push({ cwd, ...worktreeSetup });
          return Effect.succeed({
            worktreeSetup: {
              copyFiles: worktreeSetup.copyFiles.map((f) => f.trim()).filter((f) => f !== ""),
              setupCommand: worktreeSetup.setupCommand.trim() === "" ? "" : worktreeSetup.setupCommand,
            },
            seq: 10,
          });
        }),
      ),
    ),
  );

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(PanelTest, {
      preferences: defaultPreferences,
      settings: defaultSettings,
      projects: [projectA, projectB],
      homeDir: "/Users/me",
      connected: true,
    });

    yield* play.click(HtmlLocator.role("button", { name: "プロジェクト" }));
    yield* play.expect(HtmlLocator.role("heading", { name: "プロジェクト" })).toExist();

    const alphaFiles = HtmlLocator.role("textbox", { name: "alpha でコピーするファイル / フォルダ" });
    const alphaCmd = HtmlLocator.role("textbox", { name: "alpha のセットアップコマンド" });
    const betaCmd = HtmlLocator.role("textbox", { name: "beta のセットアップコマンド" });

    yield* play.expect(alphaFiles).toHaveValue(".env");
    yield* play.expect(alphaCmd).toHaveValue("bun install");
    yield* play.expect(betaCmd).toHaveValue("");

    const alphaSection = HtmlLocator.role("region", { name: "alpha" });
    yield* play.type(alphaFiles, ".env\n.env.local");
    yield* play.type(alphaCmd, "bun install\nbun run codegen");
    yield* play.click(Locator.inside(alphaSection, HtmlLocator.role("button", { name: "保存" })));

    expect(savedCalls).toEqual([
      {
        cwd: "/Users/me/src/alpha",
        copyFiles: [".env", ".env.local"],
        setupCommand: "bun install\nbun run codegen",
      },
    ]);
    yield* play.expect(Locator.inside(alphaSection, HtmlLocator.role("status"))).toHaveText("保存しました");
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});

test("ProjectSetupCard takes back a draft, reports a failed save, and follows the server's changes", () => {
  const project = (setupCommand: string, copyFiles: ReadonlyArray<string> = [".env"]) =>
    makeProject("/Users/me/alpha", { worktreeSetup: { copyFiles, setupCommand } });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectSetupCardNoDeps, { project: project("bun install"), connected: true });
    const files = HtmlLocator.role("textbox", { name: "alpha でコピーするファイル / フォルダ" });
    const command = HtmlLocator.role("textbox", { name: "alpha のセットアップコマンド" });
    const save = HtmlLocator.role("button", { name: "保存" });
    const reset = HtmlLocator.role("button", { name: "元に戻す" });

    s.expect(save)
      .toBeDisabled()
      .expect(reset)
      .toBeDisabled()
      .type(files, " .env \n\n.env.local")
      .type(command, "make")
      .click(reset)
      .expect(files)
      .toHaveValue(".env")
      .expect(command)
      .toHaveValue("bun install")
      .expect(save)
      .toBeDisabled();

    // Paths go without blank lines and the space around them; a failed save keeps what was typed
    s.type(files, " .env \n\n.env.local").submit(HtmlLocator.role("form")).expectExact(UpdateProjectWorktreeSetup);
    expect(s.pending[0]?.command.args).toEqual({
      cwd: "/Users/me/alpha",
      worktreeSetup: { copyFiles: [".env", ".env.local"], setupCommand: "bun install" },
    });
    s.fail(UpdateProjectWorktreeSetup, new CommandError({ message: "disk full" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("disk full")
      .expect(files)
      .toHaveValue(" .env \n\n.env.local");

    // A change to the rest of the project leaves the draft
    s.props({ project: { ...project("bun install"), branch: "develop" }, connected: true })
      .expect(files)
      .toHaveValue(" .env \n\n.env.local")
      .props({ project: project("bun ci", ["certs"]), connected: true })
      .expect(files)
      .toHaveValue("certs")
      .expect(command)
      .toHaveValue("bun ci")
      .expect(save)
      .toBeDisabled();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("AgentsSection reports the default model and effort picked, and null for the agent's own", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AgentsSection, {
      agents: {
        ...defaultSettings.agents,
        // A default that is not among the models shown stays in the list
        claude: { permissionMode: "default", defaultModel: "retired", defaultEffort: "high", visibleModels: ["opus"] },
      },
      connected: true,
      saving: false,
      refreshing: false,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
    });
    expect(selectValues(s, "claude:default-model", "デフォルト Model")).toEqual(["", "retired", "opus"]);
    s.childEmit(SelectMenu, "claude:default-model", pick("opus"))
      .emitted(AgentsSectionEvents.ChangedAgentDefaultModel({ provider: "claude", model: "opus" }))
      .childEmit(SelectMenu, "claude:default-model", pick(""))
      .emitted(AgentsSectionEvents.ChangedAgentDefaultModel({ provider: "claude", model: null }))
      .childEmit(SelectMenu, "claude:default-effort", pick("low"))
      .emitted(AgentsSectionEvents.ChangedAgentDefaultEffort({ provider: "claude", effort: "low" }))
      .childEmit(SelectMenu, "claude:default-effort", pick(""))
      .emitted(AgentsSectionEvents.ChangedAgentDefaultEffort({ provider: "claude", effort: null }));
  }).pipe(Effect.scoped, Effect.runSync);
});
