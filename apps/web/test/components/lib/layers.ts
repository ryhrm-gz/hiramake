import { Effect, Layer } from "effect";
import {
  AddRepository,
  AddRepositoryResult,
  ChangeRepositoryIcon,
  ConfirmDeleteThread,
  ConfirmInitGit,
  ConfirmRemoveRepository,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  CopyText,
  CreateRepository,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  MarkThreadRead,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  PickNewFolder,
  RemoveRepository,
  RenameRepository,
  RemoveWorktree,
  RunWorktreeSetup,
  SendGitAction,
} from "../../../src/services/Commands";
import { changesLayer } from "../../../src/fixtures/changes";
import { fileQueriesLayer } from "../../../src/fixtures/files";
import {
  MergeFromBase,
  MergeIntoBase,
  PullMainWorktrees,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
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
import { SaveOpenTabs } from "../../../src/services/OpenTabsStore";
import { quietAppLayer } from "../../../src/fixtures/commands";
import { projectCommandsLayer } from "../../../src/fixtures/projects";
import { pullRequestLayer } from "../../../src/fixtures/pullRequest";
import { makeGitStatus } from "../../../src/fixtures/git";
import { RefreshProviderModels } from "../../../src/services/ProviderQueries";

export const unusedRepositoryLayers = Layer.mergeAll(
  projectCommandsLayer,
  RefreshProviderModels.toLayer(() => Effect.void),
  AddRepository.toLayer(({ cwd }) => Effect.succeed(AddRepositoryResult.Added({ cwd, seq: 1 }))),
  CreateRepository.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
  ChangeRepositoryIcon.toLayer(() => Effect.void),
  ConfirmInitGit.toLayer(() => Effect.succeed(false)),
  RemoveRepository.toLayer(() => Effect.void),
  RenameRepository.toLayer(() => Effect.void),
  CreateWorktree.toLayer(() => Effect.die("unused")),
  RemoveWorktree.toLayer(() => Effect.die("unused")),
  DiscardWorktree.toLayer(() => Effect.die("unused")),
  RunWorktreeSetup.toLayer(() => Effect.die("unused")),
  ConfirmRemoveRepository.toLayer(() => Effect.succeed(false)),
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
  changesLayer(),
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
  quietAppLayer,
  SaveOpenTabs.toLayer(() => Effect.void),
  SaveLayout.toLayer(() => Effect.void),
);

export const unusedTerminalLayers = Layer.mergeAll(
  WorktreeTerminals.toLayer(() => Effect.succeed([])),
  OpenTerminal.toLayer(() => Effect.die("unused")),
  CloseTerminal.toLayer(() => Effect.die("unused")),
);
