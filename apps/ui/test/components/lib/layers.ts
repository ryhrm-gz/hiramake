import { Effect, Layer } from "effect";
import { CopyText, OpenInEditor, OpenInTerminal, StartGitAction } from "../../../src/services/Commands";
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
} from "../../../src/services/GitQueries";
import { CloseTerminal, CreateTerminal, WorktreeTerminals } from "../../../src/services/TerminalQueries";
import { SaveLayout } from "../../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../../src/services/OpenTabsStore";
import { noSendKeyChangesLayer } from "../../../src/fixtures/commands";
import { OpenSettings } from "../../../src/services/AppSettings";
import { makeGitStatus } from "./builders";

export const unusedGitLayers = Layer.mergeAll(
  fileQueriesLayer({ contents: {} }),
  WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(makeGitStatus(path))),
  WorktreeGitBranchChanges.toLayer(() => Effect.die("unused")),
  WorktreeGitDiff.toLayer(({ path, file, scope }) =>
    Effect.succeed({ path, file, scope, patch: "", binary: false, truncated: false }),
  ),
  StartGitAction.toLayer(() => Effect.die("unused")),
  PushBranch.toLayer(() => Effect.die("unused")),
  MergeFromBase.toLayer(() => Effect.die("unused")),
  MergeIntoBase.toLayer(() => Effect.die("unused")),
  RefreshWorktreeGit.toLayer(() => Effect.void),
  RefreshAllWorktreeGit.toLayer(() => Effect.void),
  PullPrimaryBranches.toLayer(() => Effect.void),
  OpenInEditor.toLayer(({ path }) => Effect.succeed({ path })),
  OpenInTerminal.toLayer(({ path }) => Effect.succeed({ path })),
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
  noSendKeyChangesLayer,
  OpenSettings.toLayer(() => Effect.void),
  SaveOpenTabs.toLayer(() => Effect.void),
  SaveLayout.toLayer(() => Effect.void),
);

export const unusedTerminalLayers = Layer.mergeAll(
  WorktreeTerminals.toLayer(() => Effect.succeed([])),
  CreateTerminal.toLayer(() => Effect.die("unused")),
  CloseTerminal.toLayer(() => Effect.die("unused")),
);
