import { Effect, Layer } from "effect";
import {
  AddProject,
  AddProjectResult,
  ChangeProjectIcon,
  ConfirmDeleteThread,
  ConfirmInitGit,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  CopyText,
  CreateProject,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  MarkThreadRead,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  PickNewFolder,
  RemoveProject,
  RenameProject,
  RemoveWorktree,
  RunWorktreeSetup,
  SendGitAction,
} from "../../../src/services/Commands";
import { fileQueriesLayer } from "../../../src/fixtures/files";
import {
  MergeFromBase,
  MergeIntoBase,
  PullMainWorktrees,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  ThreadTurnChanges,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../../src/services/GitQueries";
import {
  CloseTerminal,
  OpenTerminal,
  StartRun,
  StopRun,
  WorktreeTerminals,
} from "../../../src/services/TerminalQueries";
import { SaveLayout } from "../../../src/services/LayoutStore";
import { LiveResources } from "../../../src/services/ResourceQueries";
import { SaveOpenTabs } from "../../../src/services/OpenTabsStore";
import { quietAppLayer } from "../../../src/fixtures/commands";
import { pullRequestLayer } from "../../../src/fixtures/pullRequest";
import { makeGitStatus } from "../../../src/fixtures/git";
import { RefreshProviderModels } from "../../../src/services/ProviderQueries";

export const unusedProjectLayers = Layer.mergeAll(
  RefreshProviderModels.toLayer(() => Effect.void),
  AddProject.toLayer(({ cwd }) => Effect.succeed(AddProjectResult.Added({ cwd, seq: 1 }))),
  CreateProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
  ChangeProjectIcon.toLayer(() => Effect.void),
  ConfirmInitGit.toLayer(() => Effect.succeed(false)),
  RemoveProject.toLayer(() => Effect.void),
  RenameProject.toLayer(() => Effect.void),
  CreateWorktree.toLayer(() => Effect.die("unused")),
  RemoveWorktree.toLayer(() => Effect.die("unused")),
  DiscardWorktree.toLayer(() => Effect.die("unused")),
  RunWorktreeSetup.toLayer(() => Effect.die("unused")),
  ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
  ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
  ConfirmSkipTeardown.toLayer(() => Effect.succeed(false)),
  StartRun.toLayer(() => Effect.die("unused")),
  StopRun.toLayer(() => Effect.die("unused")),
  ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
  DeleteThread.toLayer(() => Effect.die("unused")),
  MarkThreadRead.toLayer(() => Effect.die("unused")),
  PickDirectory.toLayer(() => Effect.succeed(null)),
  PickNewFolder.toLayer(() => Effect.succeed(null)),
);

export const unusedGitLayers = Layer.mergeAll(
  fileQueriesLayer({ contents: {} }),
  WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(makeGitStatus(path))),
  pullRequestLayer({ pullRequest: null, problem: null }),
  WorktreeGitBranchChanges.toLayer(() => Effect.die("unused")),
  ThreadTurnChanges.toLayer(() => Effect.die("unused")),
  WorktreeGitDiff.toLayer(({ file, scope }) =>
    Effect.succeed({ file, scope, patch: "", binary: false, truncated: false }),
  ),
  SendGitAction.toLayer(() => Effect.die("unused")),
  PushBranch.toLayer(() => Effect.die("unused")),
  MergeFromBase.toLayer(() => Effect.die("unused")),
  MergeIntoBase.toLayer(() => Effect.die("unused")),
  RefreshWorktreeGit.toLayer(() => Effect.void),
  RefreshAllWorktreeGit.toLayer(() => Effect.void),
  PullMainWorktrees.toLayer(() => Effect.void),
  OpenInEditor.toLayer(() => Effect.void),
  OpenInTerminal.toLayer(() => Effect.void),
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
  LiveResources.toLayer(() => Effect.succeed([])),
  quietAppLayer,
  SaveOpenTabs.toLayer(() => Effect.void),
  SaveLayout.toLayer(() => Effect.void),
);

export const unusedTerminalLayers = Layer.mergeAll(
  WorktreeTerminals.toLayer(() => Effect.succeed([])),
  OpenTerminal.toLayer(() => Effect.die("unused")),
  CloseTerminal.toLayer(() => Effect.die("unused")),
);
