import { Case } from "effect/ui/testing";
import {
  binaryFile,
  branchFile,
  conflictedFile,
  gitFailureLayer,
  gitLayer,
  gitLoadingLayer,
  longPatch,
  makeGitStatus,
  modifiedFile,
  renamedFile,
  stagedFile,
  untrackedFile,
} from "../../fixtures/git";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { DiffFileList, DiffFileListMessage } from "./DiffFileList";
import { GitDiffPanelNoDeps } from "./GitDiffPanel";
import { uncommittedGroups } from "./lib/diffEntries";
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel";

const props = { path: FIXTURE_CWD, connected: true, active: true, commentable: true, threadId: null };

const mixedFiles = [
  modifiedFile("apps/desktop/src/renderer/App.ts", 5, 2),
  modifiedFile("apps/desktop/src/renderer/sharedStyles.ts", 12, 30),
  stagedFile("apps/server/src/terminal.ts", "added", 184, 0),
  stagedFile("packages/protocol/src/old-api.ts", "deleted", 0, 96),
  renamedFile("docs/setup.md", "docs/getting-started.md"),
  untrackedFile("apps/desktop/src/renderer/ThreadPanel.cases.ts", 240),
  binaryFile("apps/desktop/assets/icon.png"),
];

/** A worktree that committed some of its work. */
const branchStatus = makeGitStatus(FIXTURE_CWD, {
  branch: "feat/sidebar-ellipsis",
  baseBranch: "main",
  commitsAheadOfBase: 3,
  files: [modifiedFile("apps/desktop/src/renderer/App.ts", 5, 2), untrackedFile("docs/notes.md", 12)],
});

const branchFiles = [
  branchFile("apps/desktop/src/renderer/App.ts", "modified", 42, 18),
  branchFile("apps/server/src/terminal.ts", "added", 184, 0),
  branchFile("docs/getting-started.md", "renamed", 3, 1, "docs/setup.md"),
  branchFile("packages/protocol/src/old-api.ts", "deleted", 0, 96),
  branchFile("docs/notes.md", "untracked", 12, 0),
];

export const GitDiffPanelCases = Case.make(GitDiffPanelNoDeps, {
  mixed: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "feat/sidebar-ellipsis",
        upstream: "origin/feat/sidebar-ellipsis",
        ahead: 2,
        behind: 1,
        baseBranch: "main",
        commitsAheadOfBase: 3,
        files: mixedFiles,
      }),
    }),
  },
  clean: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }),
  },
  committed: {
    props,
    layer: gitLayer({ status: { ...branchStatus, files: [], totalFiles: 0 }, branchFiles }),
  },
  branch: {
    props,
    messages: [GitDiffPanelMessage.PickedView({ view: "branch" })],
    layer: gitLayer({ status: branchStatus, branchFiles }),
  },
  turn: {
    props: { ...props, threadId: "thread-1" },
    messages: [GitDiffPanelMessage.PickedView({ view: "turn" })],
    layer: gitLayer({ status: branchStatus, turn: { running: false, files: branchFiles.slice(0, 3) } }),
  },
  turnUnchanged: {
    props: { ...props, threadId: "thread-1" },
    messages: [GitDiffPanelMessage.PickedView({ view: "turn" })],
    layer: gitLayer({ status: branchStatus, turn: { running: true, files: [] } }),
  },
  turnNotRecorded: {
    props: { ...props, threadId: "thread-1" },
    messages: [GitDiffPanelMessage.PickedView({ view: "turn" })],
    layer: gitLayer({ status: branchStatus }),
  },
  branchUnchanged: {
    props,
    messages: [GitDiffPanelMessage.PickedView({ view: "branch" })],
    layer: gitLayer({ status: { ...branchStatus, commitsAheadOfBase: 0, files: [], totalFiles: 0 } }),
  },
  loading: {
    props,
    layer: gitLoadingLayer,
  },
  slowNetwork: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: mixedFiles }), latency: "1500 millis" }),
  },
  failed: {
    props,
    layer: gitFailureLayer("fatal: not a git repository (or any of the parent directories): .git"),
  },
  disconnected: {
    props: { ...props, connected: false },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: mixedFiles }) }),
  },
  detachedHead: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, { branch: null, detached: true, files: [modifiedFile("README.md", 1, 1)] }),
    }),
  },
  binarySelected: {
    props,
    messages: [GitDiffPanelMessage.SelectedFile({ file: "apps/desktop/assets/icon.png", scope: "unstaged" })],
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: mixedFiles }) }),
  },
  longDiff: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, { files: [untrackedFile("src/generated/values.ts", 600)] }),
      patches: { "src/generated/values.ts": longPatch("src/generated/values.ts", 600) },
      truncated: ["src/generated/values.ts"],
    }),
  },
  manyFiles: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        files: Array.from({ length: 80 }, (_, i) =>
          modifiedFile(`packages/very/deeply/nested/directory/structure/module-${i}/index.ts`, i, i % 7),
        ),
        totalFiles: 1240,
        filesTruncated: true,
      }),
    }),
  },
  conflicted: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        files: [conflictedFile("apps/desktop/src/renderer/App.ts"), modifiedFile("README.md", 3, 0)],
      }),
    }),
  },
});

export const DiffFileListCases = Case.make(DiffFileList, {
  filtered: {
    props: {
      groups: uncommittedGroups(mixedFiles),
      selectedFile: "apps/desktop/src/renderer/App.ts",
      selectedScope: "unstaged",
    },
    messages: [DiffFileListMessage.UpdatedFilter({ filter: "renderer" })],
  },
});
