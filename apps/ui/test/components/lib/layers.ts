import { Effect, Layer } from "effect";
import { CopyText, OpenInEditor, OpenInTerminal, SendGitAction } from "../../../src/services/Commands";
import { fileQueriesLayer } from "../../../src/fixtures/files";
import {
  MergeFromBase,
  MergeIntoBase,
  PullPrimaryBranches,
  PushBranch,
  RefreshAllWorktreeGit,
  RefreshWorktreeGit,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
  WorktreeMergedPullRequest,
} from "../../../src/services/GitQueries";
import { CloseTerminal, OpenTerminal, WorktreeTerminals } from "../../../src/services/TerminalQueries";
import { SaveLayout } from "../../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../../src/services/OpenTabsStore";
import { quietAppLayer } from "../../../src/fixtures/commands";
import { makeGitStatus } from "./builders";

export const unusedGitLayers = Layer.mergeAll(
  fileQueriesLayer({ contents: {} }),
  WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(makeGitStatus(path))),
  WorktreeMergedPullRequest.toLayer(() => Effect.succeed(null)),
  WorktreeGitBranchChanges.toLayer(() => Effect.die("unused")),
  WorktreeGitDiff.toLayer(({ path, file, scope }) =>
    Effect.succeed({ path, file, scope, patch: "", binary: false, truncated: false }),
  ),
  SendGitAction.toLayer(() => Effect.die("unused")),
  PushBranch.toLayer(() => Effect.die("unused")),
  MergeFromBase.toLayer(() => Effect.die("unused")),
  MergeIntoBase.toLayer(() => Effect.die("unused")),
  RefreshWorktreeGit.toLayer(() => Effect.void),
  RefreshAllWorktreeGit.toLayer(() => Effect.void),
  PullPrimaryBranches.toLayer(() => Effect.void),
  OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
  OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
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
