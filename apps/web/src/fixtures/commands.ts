/**
 * Fake Command Layers. Each comes in a few behaviours, so a case can show
 * the panel while a Command is in flight, after it succeeds or after it fails.
 */
import type { ProviderCatalogEntry } from "@hiramake/protocol";
import { Effect, Layer, Stream } from "effect";
import {
  AddRepository,
  AddRepositoryResult,
  ChangeRepositoryIcon,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRewindThread,
  ConfirmInitGit,
  ConfirmRemoveRepository,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  CopyText,
  CreateRepository,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  ClearUsageStop,
  ContinueStoppedThread,
  InterruptThread,
  SetUsageResume,
  RewindThread,
  MarkThreadRead,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  PickNewFolder,
  RemoveRepository,
  RemoveQueuedMessage,
  RemoveWorktree,
  RenameRepository,
  RespondToApproval,
  RunWorktreeSetup,
  SendFollowUp,
  SendQueuedMessage,
  SendTurn,
  SetEffort,
  SetModel,
  SendGitAction,
  ShowToast,
  StartGitAction,
  StartThread,
  WorktreeRemovalResult,
} from "../services/Commands";
import { SaveLayout } from "../services/LayoutStore";
import { SaveOpenTabs } from "../services/OpenTabsStore";
import { ShownWorktree } from "../services/ShownWorktree";
import { PullRequestsToOpen } from "../services/PullRequestsToOpen";
import { ThreadsToOpen } from "../services/ThreadsToOpen";
import { WindowInFront } from "../services/WindowInFront";
import { WindowVisible } from "../services/WindowVisible";
import { LiveUsage, ProviderModels, RefreshProviderModels } from "../services/ProviderQueries";
import { AddPassageComment } from "../services/PassageComments";
import { ForwardTargets } from "../services/ThreadQueries";
import { catalogForProvider } from "../state/WorkspaceState";
import { artifactsLayer } from "./artifacts";
import { attachmentsLayer } from "./attachments";
import { fileQueriesLayer } from "./files";
import {
  projectCommandsLayer,
  threadProjectCommandsFailingLayer,
  threadProjectCommandsLayer,
  threadProjectCommandsPendingLayer,
} from "./projects";
import { toolOutputFailingLayer, toolOutputLayer } from "./toolOutputs";
import { forwardTargets } from "./workspace";

/** Copies nothing, and shows no notice of it. */
const copyLayer = Layer.mergeAll(
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
  ShowToast.toLayer(() => Effect.void),
);

/** A thread goes back without a question. Nothing leaves the timeline, which no server follows. */
const rewindLayer = Layer.mergeAll(
  ConfirmRewindThread.toLayer(() => Effect.succeed(true)),
  RewindThread.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  AddPassageComment.layer,
);

/** A third is left of the 5 hours, and more than half of the week. */
const usageLayer = LiveUsage.toLayer(() =>
  Effect.succeed({
    windows: [
      { kind: "fiveHour", models: null, usedPercent: 66, resetsAt: null },
      { kind: "weekly", models: null, usedPercent: 41, resetsAt: null },
    ],
    error: null,
  }),
);

const forwardTargetsLayer = ForwardTargets.toLayer(() => Effect.succeed(forwardTargets));

/** Thread Commands that succeed after a short delay, so the busy labels flash. */
export const threadCommandsLayer = Layer.mergeAll(
  SendTurn.toLayer(() => Effect.succeed({ turnId: "turn-fake" }).pipe(Effect.delay("700 millis"))),
  SendFollowUp.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  SendQueuedMessage.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  RemoveQueuedMessage.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  InterruptThread.toLayer(() => Effect.void.pipe(Effect.delay("700 millis"))),
  ClearUsageStop.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  SetUsageResume.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  ContinueStoppedThread.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  threadProjectCommandsLayer,
  usageLayer,
  RespondToApproval.toLayer(() => Effect.void.pipe(Effect.delay("700 millis"))),
  rewindLayer,
  SetModel.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  SetEffort.toLayer(() => Effect.void.pipe(Effect.delay("400 millis"))),
  copyLayer,
  forwardTargetsLayer,
  artifactsLayer,
  fileQueriesLayer(),
  attachmentsLayer,
  toolOutputLayer(),
);

/** Thread Commands that never finish: the panel stays in its busy state. */
export const threadCommandsPendingLayer = Layer.mergeAll(
  SendTurn.toLayer(() => Effect.never),
  SendFollowUp.toLayer(() => Effect.never),
  SendQueuedMessage.toLayer(() => Effect.never),
  RemoveQueuedMessage.toLayer(() => Effect.never),
  InterruptThread.toLayer(() => Effect.never),
  ClearUsageStop.toLayer(() => Effect.never),
  SetUsageResume.toLayer(() => Effect.never),
  ContinueStoppedThread.toLayer(() => Effect.never),
  threadProjectCommandsPendingLayer,
  usageLayer,
  RespondToApproval.toLayer(() => Effect.never),
  rewindLayer,
  SetModel.toLayer(() => Effect.never),
  SetEffort.toLayer(() => Effect.never),
  copyLayer,
  ForwardTargets.toLayer(() => Effect.never),
  artifactsLayer,
  fileQueriesLayer(),
  attachmentsLayer,
  toolOutputLayer(),
);

/** Thread Commands that all fail with `message`. */
export const threadCommandsFailingLayer = (message: string) =>
  Layer.mergeAll(
    SendTurn.toLayer(() => Effect.fail(new CommandError({ message }))),
    SendFollowUp.toLayer(() => Effect.fail(new CommandError({ message }))),
    SendQueuedMessage.toLayer(() => Effect.fail(new CommandError({ message }))),
    RemoveQueuedMessage.toLayer(() => Effect.fail(new CommandError({ message }))),
    InterruptThread.toLayer(() => Effect.fail(new CommandError({ message }))),
    ClearUsageStop.toLayer(() => Effect.fail(new CommandError({ message }))),
    SetUsageResume.toLayer(() => Effect.fail(new CommandError({ message }))),
    ContinueStoppedThread.toLayer(() => Effect.fail(new CommandError({ message }))),
    threadProjectCommandsFailingLayer(message),
    usageLayer,
    RespondToApproval.toLayer(() => Effect.fail(new CommandError({ message }))),
    ConfirmRewindThread.toLayer(() => Effect.succeed(true)),
    RewindThread.toLayer(() => Effect.fail(new CommandError({ message }))),
    AddPassageComment.layer,
    SetModel.toLayer(() => Effect.fail(new CommandError({ message }))),
    SetEffort.toLayer(() => Effect.fail(new CommandError({ message }))),
    copyLayer,
    ForwardTargets.toLayer(() => Effect.fail(new CommandError({ message }))),
    artifactsLayer,
    fileQueriesLayer(),
    attachmentsLayer,
    toolOutputFailingLayer(message),
  );

// --- NewThreadPanel --------------------------------------------------------

export const startThreadLayer = Layer.mergeAll(
  CreateWorktree.toLayer(({ repositoryCwd }) =>
    Effect.succeed({ path: `${repositoryCwd}/../wt-new`, branch: "new-branch", seq: 1 }).pipe(
      Effect.delay("400 millis"),
    ),
  ),
  StartThread.toLayer(() => Effect.succeed({ threadId: "t-started" }).pipe(Effect.delay("900 millis"))),
  StartGitAction.toLayer(() => Effect.succeed({ threadId: "t-git-action" }).pipe(Effect.delay("900 millis"))),
);
export const startThreadFailingLayer = (message: string) =>
  Layer.mergeAll(
    CreateWorktree.toLayer(() => Effect.fail(new CommandError({ message }))),
    StartThread.toLayer(() => Effect.fail(new CommandError({ message }))),
    StartGitAction.toLayer(() => Effect.fail(new CommandError({ message }))),
  );

// --- Provider models -------------------------------------------------------

/** The agents that `catalog` leaves out never answer. */
export const providerModelsLayer = (catalog: ReadonlyArray<ProviderCatalogEntry>) =>
  ProviderModels.toLayer(({ provider }) => {
    const entry = catalogForProvider(catalog, provider);
    return entry === undefined ? Effect.never : Effect.succeed(entry);
  });

/** The app around the page does nothing: no thread or pull request is picked in it, and its window never comes to the front. */
export const quietAppLayer = Layer.mergeAll(
  Layer.succeed(ThreadsToOpen, Stream.empty),
  Layer.succeed(PullRequestsToOpen, Stream.empty),
  Layer.succeed(WindowInFront, Stream.empty),
  Layer.succeed(WindowVisible, Stream.empty),
  ShownWorktree.layer,
);

/** Saves nothing, so every case opens on its own tabs. */
const saveOpenTabsLayer = SaveOpenTabs.toLayer(() => Effect.void);

/** Saves nothing, so every case opens in its own layout. */
const saveLayoutLayer = SaveLayout.toLayer(() => Effect.void);

const removedWorktree = Effect.succeed(WorktreeRemovalResult.Removed({ branchError: null }));

// --- App -------------------------------------------------------------------

/**
 * The App's own Commands. Picking a folder, or where a new one goes, answers `pickedDirectory`,
 * and the dialogs that remove a repository, a worktree or a thread answer `confirmRemove`.
 */
export const appCommandsLayer = (
  options: {
    readonly pickedDirectory?: string | null;
    readonly confirmRemove?: boolean;
  } = {},
) =>
  Layer.mergeAll(
    PickDirectory.toLayer(() => Effect.succeed(options.pickedDirectory ?? null).pipe(Effect.delay("300 millis"))),
    PickNewFolder.toLayer(() => Effect.succeed(options.pickedDirectory ?? null).pipe(Effect.delay("300 millis"))),
    AddRepository.toLayer(({ cwd }) =>
      Effect.succeed(AddRepositoryResult.Added({ cwd, seq: 1000 })).pipe(Effect.delay("500 millis")),
    ),
    CreateRepository.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1000 }).pipe(Effect.delay("500 millis"))),
    ChangeRepositoryIcon.toLayer(() => Effect.void),
    ConfirmInitGit.toLayer(() => Effect.succeed(true)),
    RemoveRepository.toLayer(() => Effect.void),
    RenameRepository.toLayer(() => Effect.void),
    CreateWorktree.toLayer(({ repositoryCwd }) =>
      Effect.succeed({ path: `${repositoryCwd}-wt/new`, branch: "new", seq: 1000 }).pipe(Effect.delay("800 millis")),
    ),
    RemoveWorktree.toLayer(() => removedWorktree.pipe(Effect.delay("800 millis"))),
    DiscardWorktree.toLayer(() => removedWorktree.pipe(Effect.delay("800 millis"))),
    RunWorktreeSetup.toLayer(() => Effect.void.pipe(Effect.delay("500 millis"))),
    ConfirmRemoveRepository.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    ConfirmRemoveWorktree.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    ConfirmSkipTeardown.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    ConfirmDeleteThread.toLayer(() => Effect.succeed(options.confirmRemove ?? false)),
    DeleteThread.toLayer(() => Effect.void),
    MarkThreadRead.toLayer(() => Effect.void),
    SendGitAction.toLayer(() => Effect.void.pipe(Effect.delay("800 millis"))),
    OpenInEditor.toLayer(() => Effect.void),
    OpenInTerminal.toLayer(() => Effect.void),
    RefreshProviderModels.toLayer(() => Effect.void),
    projectCommandsLayer,
    quietAppLayer,
    saveOpenTabsLayer,
    saveLayoutLayer,
  );
