import { expect, test } from "bun:test";
import { standingOf } from "../src/components/git/lib/gitOperations";
import { makeGitStatus, modifiedFile } from "../src/fixtures/git";
import { makeCheck, makePullRequest } from "../src/fixtures/pullRequest";

const pushed = { remote: "origin", ahead: 0, behind: 0 };
/** A worktree with all of its branch in the pull request. */
const status = (overrides: Parameters<typeof makeGitStatus>[1] = {}) =>
  makeGitStatus("/wt/feat", {
    branch: "feat",
    headOid: "abc",
    baseBranch: "main",
    commitsAheadOfBase: 2,
    push: pushed,
    ...overrides,
  });
const changed = status({ files: [modifiedFile("a.ts", 1, 0)] });

test("a worktree can be removed once its merged pull request has all there is in it", () => {
  const merged = makePullRequest({ state: "merged" });
  expect(standingOf(status(), merged)).toBe("removable");
  expect(standingOf(changed, merged)).toBeNull();
  expect(standingOf(status({ headOid: "def" }), merged)).toBeNull();
  // The repository's own folder.
  expect(standingOf(status(), { ...merged, ofWorktree: false })).toBeNull();
});

test("a pull request is mergeable once nothing else is left to do or to wait for", () => {
  expect(standingOf(status(), makePullRequest())).toBe("mergeable");
  expect(standingOf(status(), makePullRequest({ checks: [makeCheck("test", "passed")] }))).toBe("mergeable");
  for (const left of [
    { isDraft: true },
    { autoMerge: true },
    { mergeState: "blocked" },
    { mergeState: "behind" },
    { mergeState: "unknown" },
    { checks: [makeCheck("test", "pending")] },
    { checks: [makeCheck("test", "failed")] },
  ] as const) {
    expect(standingOf(status(), makePullRequest(left))).toBeNull();
  }
  // Also where an agent could not push a fix, and the button offers the merge.
  const failed = makePullRequest({ checks: [makeCheck("test", "failed")] });
  expect(standingOf(status({ push: { ...pushed, behind: 1 } }), failed)).toBeNull();
  expect(standingOf(status({ push: { ...pushed, ahead: 1 } }), makePullRequest())).toBeNull();
  expect(standingOf(changed, makePullRequest())).toBeNull();
});

test("conflicts come before what a reviewer asks for", () => {
  const review = { review: "changesRequested" } as const;
  expect(standingOf(status(), makePullRequest(review))).toBe("changesRequested");
  expect(standingOf(status(), makePullRequest({ ...review, mergeState: "conflicts" }))).toBe("conflicts");
  const conflicted = status({ files: [{ ...modifiedFile("a.ts", 0, 0), unstaged: "conflicted" }] });
  expect(standingOf(conflicted, null)).toBe("conflicts");
  expect(standingOf(status(), null)).toBeNull();
});
