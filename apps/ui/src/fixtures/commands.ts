/**
 * Fake Command Layers. Each comes in a few behaviours, so a case can show
 * the panel while a Command is in flight, after it succeeds or after it fails.
 */
import { applySettingsUpdate, defaultSettings, type ProviderCatalogEntry, type WorktreeUse } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  InterruptThread,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RespondToApproval,
  RunWorktreeSetup,
  SendTurn,
  SetEffort,
  SetModel,
  StartGitAction,
  StartThread,
  UpdateProjectWorktreeSetup,
  UpdateSettings,
} from "../services/Commands";
import { SaveLayout } from "../services/LayoutStore";
import { SaveOpenTabs } from "../services/OpenTabsStore";
import { SavePreferences } from "../services/PreferencesStore";
import { ProviderModels, RefreshProviderModels } from "../services/ProviderQueries";
import { attachmentsLayer, attachmentsPendingLayer } from "./attachments";
import { promptLayer } from "./prompt";
import { toolOutputFailingLayer, toolOutputLayer } from "./toolOutputs";

/** Thread Commands that succeed after a short delay, so the busy labels flash. */
export const threadCommandsLayer = Layer.mergeAll(
  SendTurn.toLayer(() => Effect.succeed({ turnId: "turn-fake" }).pipe(Effect.delay("700 millis"))),
  InterruptThread.toLayer(({ threadId }) => Effect.succeed({ threadId }).pipe(Effect.delay("700 millis"))),
  RespondToApproval.toLayer(({ requestId }) => Effect.succeed({ requestId }).pipe(Effect.delay("700 millis"))),
  SetModel.toLayer(({ model }) => Effect.succeed({ model }).pipe(Effect.delay("400 millis"))),
  SetEffort.toLayer(({ effort }) => Effect.succeed({ effort }).pipe(Effect.delay("400 millis"))),
  promptLayer,
  attachmentsLayer,
  toolOutputLayer(),
);

/** Thread Commands that never finish: the panel stays in its busy state. */
export const threadCommandsPendingLayer = Layer.mergeAll(
  SendTurn.toLayer(() => Effect.never),
  InterruptThread.toLayer(() => Effect.never),
  RespondToApproval.toLayer(() => Effect.never),
  SetModel.toLayer(() => Effect.never),
  SetEffort.toLayer(() => Effect.never),
  promptLayer,
  attachmentsLayer,
  toolOutputLayer(),
);

/** Thread Commands that all fail with `message`. */
export const threadCommandsFailingLayer = (message: string) =>
  Layer.mergeAll(
    SendTurn.toLayer(() => Effect.fail(new CommandError({ message }))),
    InterruptThread.toLayer(() => Effect.fail(new CommandError({ message }))),
    RespondToApproval.toLayer(() => Effect.fail(new CommandError({ message }))),
    SetModel.toLayer(() => Effect.fail(new CommandError({ message }))),
    SetEffort.toLayer(() => Effect.fail(new CommandError({ message }))),
    promptLayer,
    attachmentsLayer,
    toolOutputFailingLayer(message),
  );

// --- NewThreadPanel --------------------------------------------------------

export const startThreadLayer = Layer.mergeAll(
  StartThread.toLayer(() => Effect.succeed({ threadId: "t-started" }).pipe(Effect.delay("900 millis"))),
  promptLayer,
  attachmentsLayer,
);
export const startThreadPendingLayer = Layer.mergeAll(
  StartThread.toLayer(() => Effect.never),
  promptLayer,
  attachmentsLayer,
);
export const startThreadFailingLayer = (message: string) =>
  Layer.mergeAll(
    StartThread.toLayer(() => Effect.fail(new CommandError({ message }))),
    promptLayer,
    attachmentsLayer,
  );

/** Files stay on their way to the server. */
export const startThreadUploadingLayer = Layer.mergeAll(
  StartThread.toLayer(() => Effect.never),
  promptLayer,
  attachmentsPendingLayer,
);

// --- SettingsPanel ---------------------------------------------------------

export const updateSettingsLayer = UpdateSettings.toLayer((update) =>
  Effect.succeed({ settings: applySettingsUpdate(defaultSettings, update), seq: 99 }).pipe(Effect.delay("500 millis")),
);
export const updateSettingsPendingLayer = UpdateSettings.toLayer(() => Effect.never);
export const updateSettingsFailingLayer = (message: string) =>
  UpdateSettings.toLayer(() => Effect.fail(new CommandError({ message })));

export const updateProjectWorktreeSetupLayer = UpdateProjectWorktreeSetup.toLayer(({ worktreeSetup }) =>
  Effect.succeed({ worktreeSetup, seq: 100 }).pipe(Effect.delay("500 millis")),
);
export const updateProjectWorktreeSetupPendingLayer = UpdateProjectWorktreeSetup.toLayer(() => Effect.never);
export const updateProjectWorktreeSetupFailingLayer = (message: string) =>
  UpdateProjectWorktreeSetup.toLayer(() => Effect.fail(new CommandError({ message })));

export const providerModelsLayer = (providers: ReadonlyArray<ProviderCatalogEntry>) =>
  ProviderModels.toLayer(() => Effect.succeed({ providers }));
export const providerModelsPendingLayer = ProviderModels.toLayer(() => Effect.never);
export const providerModelsFailingLayer = (message: string) =>
  ProviderModels.toLayer(() => Effect.fail(new CommandError({ message })));

export const refreshProviderModelsLayer = (providers: ReadonlyArray<ProviderCatalogEntry>) =>
  RefreshProviderModels.toLayer(() => Effect.succeed({ providers }).pipe(Effect.delay("500 millis")));
export const refreshProviderModelsPendingLayer = RefreshProviderModels.toLayer(() => Effect.never);
export const refreshProviderModelsFailingLayer = (message: string) =>
  RefreshProviderModels.toLayer(() => Effect.fail(new CommandError({ message })));

/** Saves nothing, and leaves the page in the theme the workbench draws it in. */
export const savePreferencesLayer = SavePreferences.toLayer(() => Effect.void);

/** Saves nothing, so every case opens on its own tabs. */
export const saveOpenTabsLayer = SaveOpenTabs.toLayer(() => Effect.void);

/** Saves nothing, so every case opens in its own layout. */
export const saveLayoutLayer = SaveLayout.toLayer(() => Effect.void);

// --- App -------------------------------------------------------------------

/**
 * The App's own Commands. Picking a folder answers `pickedDirectory`, and the
 * dialogs that remove a project, a worktree or a thread answer `confirmRemove`. `keepWorktree` is why a worktree closed
 * before its first message is kept.
 */
export const appCommandsLayer = (
  options: {
    readonly pickedDirectory?: string | null;
    readonly confirmRemove?: boolean;
    readonly keepWorktree?: WorktreeUse;
  } = {},
) =>
  Layer.mergeAll(
    PickDirectory.toLayer(() => Effect.succeed(options.pickedDirectory ?? null).pipe(Effect.delay("300 millis"))),
    AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1000 }).pipe(Effect.delay("500 millis"))),
    RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
    CreateWorktree.toLayer(({ projectCwd }) =>
      Effect.succeed({ path: `${projectCwd}-wt/new`, branch: "new", seq: 1000 }).pipe(Effect.delay("800 millis")),
    ),
    RemoveWorktree.toLayer(() =>
      Effect.succeed({ deletedThreadIds: [], branchDeleted: true, seq: 1000 }).pipe(Effect.delay("800 millis")),
    ),
    DiscardWorktree.toLayer(() =>
      Effect.succeed({ kept: options.keepWorktree ?? null, branchError: null }).pipe(Effect.delay("800 millis")),
    ),
    RunWorktreeSetup.toLayer(() => Effect.void.pipe(Effect.delay("500 millis"))),
    ConfirmRemoveProject.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    ConfirmRemoveWorktree.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    ConfirmDeleteThread.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    DeleteThread.toLayer(() => Effect.void),
    StartGitAction.toLayer(() => Effect.succeed({ threadId: "t-git-action" }).pipe(Effect.delay("800 millis"))),
    OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
    OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
    savePreferencesLayer,
    saveOpenTabsLayer,
    saveLayoutLayer,
  );

/** App Commands that never finish, to hold the sidebar's busy states. */
export const appCommandsPendingLayer = Layer.mergeAll(
  PickDirectory.toLayer(() => Effect.never),
  AddProject.toLayer(() => Effect.never),
  RemoveProject.toLayer(() => Effect.never),
  CreateWorktree.toLayer(() => Effect.never),
  RemoveWorktree.toLayer(() => Effect.never),
  DiscardWorktree.toLayer(() => Effect.never),
  RunWorktreeSetup.toLayer(() => Effect.never),
  ConfirmRemoveProject.toLayer(() => Effect.succeed(true)),
  ConfirmRemoveWorktree.toLayer(() => Effect.succeed(true)),
  ConfirmDeleteThread.toLayer(() => Effect.succeed(true)),
  DeleteThread.toLayer(() => Effect.never),
  StartGitAction.toLayer(() => Effect.never),
  OpenInEditor.toLayer(() => Effect.never),
  OpenInTerminal.toLayer(() => Effect.never),
);
