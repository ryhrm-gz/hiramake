import { Case } from "effect/ui/testing";
import { gitLayer, makeGitStatus } from "../../fixtures/git";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { PrimaryBranchMarkNoDeps } from "./PrimaryBranchMark";

const layer = gitLayer({ status: makeGitStatus(FIXTURE_CWD, { primaryBranch: "main" }) });

export const PrimaryBranchMarkCases = Case.make(PrimaryBranchMarkNoDeps, {
  primary: { props: { path: FIXTURE_CWD, branch: "main", connected: true }, layer },
  other: { props: { path: FIXTURE_CWD, branch: "feat/login", connected: true }, layer },
});
