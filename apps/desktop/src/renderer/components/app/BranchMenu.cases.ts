import { Case } from "effect/ui/testing"
import { conflictedFile, gitFailureLayer, gitLayer, makeGitStatus, modifiedFile, stagedFile } from "../../fixtures/git"
import { FIXTURE_CWD } from "../../fixtures/workspace"
import { BranchMenuNoDeps } from "./BranchMenu"

const props = { path: FIXTURE_CWD, branch: "main", connected: true, committing: false }

export const BranchMenuCases = Case.make(BranchMenuNoDeps, {
  clean: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  changed: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 1, 1)] }) }) },
  open: {
    props,
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 128, 41)] }) }),
  },
  /** Nothing to commit, so its item can't be picked. */
  openClean: { props, model: { open: true }, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  openStaged: {
    props,
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, { files: [stagedFile("src/a.ts", "added", 12, 0), modifiedFile("src/b.ts", 3, 1)] }),
    }),
  },
  openConflicted: {
    props,
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [conflictedFile("src/a.ts"), modifiedFile("src/b.ts", 3, 1)] }) }),
  },
  committing: {
    props: { ...props, committing: true },
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 128, 41)] }) }),
  },
  longBranch: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "fix/terminal-resize-flicker-after-webgl-context-loss",
        files: [modifiedFile("src/a.ts", 1240, 310)],
      }),
    }),
  },
  detached: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { branch: null, detached: true }) }) },
  notRepository: { props: { ...props, branch: null }, layer: gitFailureLayer("Git リポジトリではありません") },
})
