import { Case } from "effect/ui/testing";
import { gitLayer, makeGitStatus, modifiedFile } from "../../fixtures/git";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { WorktreeGitBadgeNoDeps } from "./WorktreeGitBadge";

const files = (n: number) => Array.from({ length: n }, (_, i) => modifiedFile(`src/file-${i}.ts`, 1, 1));
const props = { path: FIXTURE_CWD, connected: true };
const tracking = { upstream: "origin/main" };

export const WorktreeGitBadgeCases = Case.make(WorktreeGitBadgeNoDeps, {
  changes: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: files(4) }) }) },
  aheadBehind: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { ...tracking, ahead: 3, behind: 12 }) }),
  },
  both: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { ...tracking, ahead: 1, files: files(128) }) }),
  },
  clean: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  manyChanges: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: files(1), totalFiles: 1240 }) }),
  },
});
