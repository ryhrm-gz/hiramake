import { Case } from "effect/ui/testing";
import { FEAT_WORKTREE, FIXTURE_CWD } from "../../fixtures/workspace";
import { NewThreadTarget, NewThreadTargetPicker } from "./NewThreadTargetPicker";

const baseTarget: NewThreadTarget = {
  repositories: [
    {
      cwd: FIXTURE_CWD,
      name: "hiramake",
      branch: "main",
      worktrees: [
        { path: FEAT_WORKTREE, label: "feat/sidebar-ellipsis" },
        { path: "/wt/swift-owl", label: "新しい Worktree (swift-owl)" },
      ],
    },
    {
      cwd: "/code/other",
      name: "other",
      branch: "develop",
      worktrees: [],
    },
  ],
  repositoryCwd: FIXTURE_CWD,
  worktreePath: null,
};

export const NewThreadTargetPickerCases = Case.make(NewThreadTargetPicker, {
  newWorktree: {
    props: { target: baseTarget, disabled: false },
  },
  mainWorktree: {
    props: { target: { ...baseTarget, worktreePath: FIXTURE_CWD }, disabled: false },
  },
  existingWorktree: {
    props: { target: { ...baseTarget, worktreePath: FEAT_WORKTREE }, disabled: false },
  },
  disabled: {
    props: { target: baseTarget, disabled: true },
  },
});
