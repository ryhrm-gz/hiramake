import { Case } from "effect/ui/testing";
import { gitFailureLayer, gitLayer, makeGitStatus, modifiedFile, untrackedFile } from "../../fixtures/git";
import { FIXTURE_CWD, FIXTURE_HOME } from "../../fixtures/workspace";
import { WorktreeBranchNoDeps } from "./WorktreeBranch";

const props = { path: FIXTURE_CWD, branch: "main", naming: false, homeDir: FIXTURE_HOME, connected: true };

export const WorktreeBranchCases = Case.make(WorktreeBranchNoDeps, {
  branch: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  changes: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("a.ts", 128, 33), untrackedFile("b.ts", 4)] }),
    }),
  },
  longBranch: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "fix/terminal-resize-flicker-after-webgl-context-loss",
        files: [modifiedFile("a.ts", 128, 33)],
      }),
    }),
  },
  detached: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { branch: null, detached: true }) }) },
  notRepository: { props: { ...props, branch: null }, layer: gitFailureLayer("Git リポジトリではありません") },
});
