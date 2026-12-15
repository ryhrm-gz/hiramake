import { Case } from "effect/ui/testing"
import {
  binaryFile,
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
} from "../../fixtures/git"
import { FIXTURE_CWD } from "../../fixtures/workspace"
import { DiffFileList, DiffFileListMessage } from "./DiffFileList"
import { GitDiffPanelNoDeps } from "./GitDiffPanel"
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel"

const props = { path: FIXTURE_CWD, title: "ade · main", connected: true, active: true }

const mixedFiles = [
  modifiedFile("apps/desktop/src/renderer/App.ts", 5, 2),
  modifiedFile("apps/desktop/src/renderer/sharedStyles.ts", 12, 30),
  stagedFile("apps/server/src/terminal.ts", "added", 184, 0),
  stagedFile("packages/protocol/src/old-api.ts", "deleted", 0, 96),
  renamedFile("docs/setup.md", "docs/getting-started.md"),
  untrackedFile("apps/desktop/src/renderer/ThreadPanel.cases.ts", 240),
  binaryFile("apps/desktop/assets/icon.png"),
]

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
        files: Array.from(
          { length: 80 },
          (_, i) => modifiedFile(`packages/very/deeply/nested/directory/structure/module-${i}/index.ts`, i, i % 7),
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
})

export const DiffFileListCases = Case.make(DiffFileList, {
  filtered: {
    props: {
      files: mixedFiles,
      selectedFile: "apps/desktop/src/renderer/App.ts",
      selectedScope: "unstaged",
    },
    messages: [DiffFileListMessage.UpdatedFilter({ filter: "renderer" })],
  },
})
