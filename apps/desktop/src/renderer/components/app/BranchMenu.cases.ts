import { Case } from "effect/ui/testing"
import { gitFailureLayer, gitLayer, makeGitStatus, modifiedFile } from "../../fixtures/git"
import { FIXTURE_CWD } from "../../fixtures/workspace"
import { BranchMenuNoDeps } from "./BranchMenu"

const props = { path: FIXTURE_CWD, branch: "main", connected: true }

export const BranchMenuCases = Case.make(BranchMenuNoDeps, {
  clean: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  changed: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 1, 1)] }) }) },
  open: {
    props,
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
