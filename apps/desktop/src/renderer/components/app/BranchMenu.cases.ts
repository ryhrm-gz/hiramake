import { Case } from "effect/ui/testing";
import { conflictedFile, gitFailureLayer, gitLayer, makeGitStatus, modifiedFile, stagedFile } from "../../fixtures/git";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { BranchMenuNoDeps } from "./BranchMenu";

const props = { path: FIXTURE_CWD, connected: true, running: null };

export const BranchMenuCases = Case.make(BranchMenuNoDeps, {
  clean: { props, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  changed: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 1, 1)] }) }),
  },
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
      status: makeGitStatus(FIXTURE_CWD, {
        files: [stagedFile("src/a.ts", "added", 12, 0), modifiedFile("src/b.ts", 3, 1)],
      }),
    }),
  },
  openConflicted: {
    props,
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, { files: [conflictedFile("src/a.ts"), modifiedFile("src/b.ts", 3, 1)] }),
    }),
  },
  committing: {
    props: { ...props, running: "commit" },
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 128, 41)] }) }),
  },
  /** Everything is committed, so the push is next. */
  pushable: {
    props,
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { push: { remote: "origin", ahead: 3, behind: 0 } }) }),
  },
  committableAndPushable: {
    props,
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        files: [modifiedFile("src/a.ts", 12, 3)],
        push: { remote: "origin", ahead: 3, behind: 0 },
      }),
    }),
  },
  behind: {
    props,
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { push: { remote: "origin", ahead: 1, behind: 2 } }) }),
  },
  pushing: {
    props: { ...props, running: "push" },
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { push: { remote: "origin", ahead: 3, behind: 0 } }) }),
  },
  /** Pushed, so what is left is the merge into the branch it came from. */
  mergeable: {
    props,
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "feat/login",
        baseBranch: "main",
        commitsAheadOfBase: 3,
        push: { remote: "origin", ahead: 0, behind: 0 },
      }),
    }),
  },
  merged: {
    props,
    model: { open: true },
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { branch: "feat/login", baseBranch: "main" }) }),
  },
  /** The base branch has moved on, and nothing was done in the worktree yet. */
  behindBase: {
    props,
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, { branch: "feat/login", baseBranch: "main", commitsBehindBase: 4 }),
    }),
  },
  /** It has moved on while something else comes next. */
  mergeableAndBehindBase: {
    props,
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "feat/login",
        baseBranch: "main",
        commitsAheadOfBase: 3,
        commitsBehindBase: 4,
      }),
    }),
  },
  creatingPullRequest: {
    props: { ...props, running: "createPullRequest" },
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "feat/login",
        baseBranch: "main",
        commitsAheadOfBase: 3,
        push: { remote: "origin", ahead: 3, behind: 0 },
      }),
    }),
  },
  longBase: {
    props: { ...props, running: "mergeIntoBase" },
    model: { open: true },
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        branch: "feat/login",
        baseBranch: "release/2026-12-terminal-rewrite",
        commitsAheadOfBase: 12,
      }),
    }),
  },
  manyLines: {
    props,
    layer: gitLayer({
      status: makeGitStatus(FIXTURE_CWD, {
        files: [modifiedFile("src/a.ts", 1240, 310)],
      }),
    }),
  },
  /** Only lines added, so the zero is faint. */
  added: {
    props,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: [modifiedFile("src/a.ts", 5, 0)] }) }),
  },
  notRepository: { props, layer: gitFailureLayer("Git リポジトリではありません") },
});
