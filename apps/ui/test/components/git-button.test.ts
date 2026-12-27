import { expect, test } from "bun:test";
import type { GitStatus, PullRequest } from "@hiramake/protocol";
import { GitButtonAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { buildGitButtonState, GitButtonEvents, GitButtonNoDeps } from "../../src/components/app/GitButton";
import { ShowGitButton } from "../../src/components/app/lib/windowParts";
import { GitOperation } from "../../src/components/git/lib/gitOperations";
import { conflictedFile, makeGitStatus, modifiedFile, untrackedFile } from "../../src/fixtures/git";
import { makeCheck, makePullRequest, makeReview } from "../../src/fixtures/pullRequest";

const path = "/Users/me/wt/feat";
const files = [modifiedFile("a.ts", 2, 0), untrackedFile("b.ts", 3)];
const push = (ahead: number, behind = 0) => ({ push: { remote: "origin", ahead, behind } });

type Options = Partial<Omit<Parameters<typeof buildGitButtonState>[0], "status">>;

const buttonOf = (status: Partial<GitStatus>, options: Options = {}) =>
  buildGitButtonState({
    pullRequest: null,
    running: null,
    ...options,
    status: makeGitStatus(path, { branch: "feat", ...status }),
  });

/** What the button does, then what its menu has, each with its note. Null without a button. */
const reads = (status: Partial<GitStatus>, options?: Options) => {
  const state = buttonOf(status, options);
  return state === null
    ? null
    : [state.main, ...state.others].map(({ label, note }) => (note === null ? label : `${label} ${note}`));
};

test("there is a git button only while git can do something", () => {
  expect(buildGitButtonState({ status: null, pullRequest: null, running: null })).toBeNull();
  expect(reads({})).toBeNull();
  expect(reads(push(0))).toBeNull();
  // The remote has commits to take in first
  expect(reads(push(1, 2))).toBeNull();
  expect(reads({ baseBranch: "main" })).toBeNull();
});

test("the git button commits, and pushes at once where it can", () => {
  expect(reads({ files })).toEqual(["コミット"]);
  expect(reads({ files, ...push(0, 1) })).toEqual(["コミット"]);
  expect(reads({ files, ...push(0) })).toEqual(["コミットしてプッシュ", "コミット"]);
  expect(reads({ files, ...push(3) })).toEqual(["コミットしてプッシュ", "コミット", "プッシュ ↑3"]);
});

test("the git button pushes, merges and takes in the base branch once there is nothing to commit", () => {
  expect(reads(push(3))).toEqual(["プッシュ ↑3"]);
  const ahead = { baseBranch: "main", commitsAheadOfBase: 2 };
  expect(reads({ ...ahead, commitsBehindBase: 1, ...push(2) })).toEqual([
    "プッシュ ↑2",
    "PR を作成",
    "main を取り込む ↓1",
    "main にマージ 2 コミット",
    "競合を解決",
  ]);
  expect(reads({ ...ahead, ...push(0) })).toEqual(["main にマージ 2 コミット", "PR を作成", "競合を解決"]);
  expect(reads({ baseBranch: "main", commitsBehindBase: 3 })).toEqual(["main を取り込む ↓3"]);
});

test("the git button has conflicts resolved before anything else", () => {
  const conflicts = { files: [modifiedFile("a.ts", 2, 0), conflictedFile("b.ts"), conflictedFile("c.ts")] };
  expect(reads(conflicts)).toEqual(["競合を解決 2 件"]);
  expect(reads({ ...conflicts, baseBranch: "main", commitsAheadOfBase: 2, commitsBehindBase: 1 })).toEqual([
    "競合を解決 2 件",
  ]);
});

test("the git button removes a worktree once a merged pull request has all of it", () => {
  // As after a squash, which leaves the commits out of the base branch, with the remote's branch deleted.
  const squashed = { headOid: "abc", baseBranch: "main", commitsAheadOfBase: 2, ...push(2) };
  const merged = { pullRequest: makePullRequest({ state: "merged" }) };
  const removal = "削除 PR #12 マージ済み";
  expect(reads(squashed, merged)).toEqual([removal]);
  expect(reads({ ...squashed, commitsBehindBase: 1 }, merged)).toEqual([removal, "main を取り込む ↓1"]);

  // What was done since would be lost.
  expect(reads({ ...squashed, files }, merged)).toEqual(reads({ ...squashed, files }));
  expect(reads({ ...squashed, headOid: "def" }, merged)).toEqual(reads(squashed));
  expect(reads(squashed)).not.toContain(removal);
  // The project's own folder does not go.
  const ofFolder = { pullRequest: makePullRequest({ state: "merged", ofWorktree: false }) };
  expect(reads(squashed, ofFolder)).toEqual(reads(squashed));
});

test("the git button has the open pull request merged once nothing is in its way", () => {
  const pushed = { baseBranch: "main", commitsAheadOfBase: 2, ...push(0) };
  const first = (pullRequest: Partial<PullRequest>, status: Partial<GitStatus> = pushed) =>
    reads(status, { pullRequest: makePullRequest(pullRequest) })?.[0];

  // It goes into the base branch by the pull request alone.
  expect(reads(pushed, { pullRequest: makePullRequest() })).toEqual(["PR をマージ #12", "PR #12", "競合を解決"]);
  expect(first({}, { ...pushed, files })).toBe("コミットしてプッシュ");
  expect(first({}, { ...pushed, ...push(1) })).toBe("プッシュ ↑1");

  const [passed, failed, running, skipped] = (["passed", "failed", "pending", "skipped"] as const).map((status) =>
    makeCheck(status, status),
  );
  expect(first({ checks: [passed!, running!, skipped!] })).toBe("PR #12 CI 1/2");
  expect(first({ checks: [passed!, running!, failed!] })).toBe("CI の失敗を修正 1 件");
  expect(first({ checks: [passed!, skipped!] })).toBe("PR をマージ #12");

  const reviews = [makeReview("alice", "changesRequested", "Rename it")];
  expect(first({ review: "changesRequested", reviews })).toBe("レビューに対応");
  expect(first({ review: "required", mergeState: "blocked" })).toBe("PR #12 レビュー待ち");
  expect(first({ isDraft: true, mergeState: "blocked" })).toBe("PR #12 ドラフト");
  expect(first({ autoMerge: true, mergeState: "blocked" })).toBe("PR #12 自動マージ待ち");
  expect(first({ mergeState: "conflicts" })).toBe("競合を解決");
  expect(first({ mergeState: "behind" }, { ...pushed, commitsBehindBase: 1 })).toBe("main を取り込む ↓1");
  expect(first({ mergeState: "behind" })).toBe("PR #12");
});

test("the git button only names the operation on its way, also when git's status is not read", () => {
  const state = {
    main: { value: "commit", label: "コミット中…", note: null },
    running: true,
    others: [],
  };
  expect(buttonOf({ files, ...push(3) }, { running: "commit" })).toEqual(state);
  expect(buildGitButtonState({ status: null, pullRequest: null, running: "commit" })).toEqual(state);
});

test("GitButton shows what git can do before GitHub has answered, and then the removal", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitButtonNoDeps, { path, connected: true, running: null });
    const status = makeGitStatus(path, { baseBranch: "main", commitsAheadOfBase: 1 });
    const pullRequest = makePullRequest({ state: "merged", branch: "main", localOid: status.headOid! });
    const stateWith = (merged: PullRequest | null) =>
      buildGitButtonState({ status, pullRequest: merged, running: null })!;
    s.loaded("status", status).expectMount(ShowGitButton({ state: stateWith(null) }));
    s.loaded("pullRequest", null).expectMount(ShowGitButton({ state: stateWith(null) }));
    // As it was before another branch was checked out.
    const known = (pullRequest: PullRequest) => ({ pullRequest, problem: null });
    s.loaded("pullRequest", known({ ...pullRequest, branch: "old" })).expectMount(
      ShowGitButton({ state: stateWith(null) }),
    );
    s.loaded("pullRequest", known(pullRequest)).expectMount(ShowGitButton({ state: stateWith(pullRequest) }));
    expect(stateWith(pullRequest).main.value).toBe("removeWorktree");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("GitButton has the app show the button, and reports what is picked in it", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitButtonNoDeps, { path, connected: true, running: null });
    const status = makeGitStatus(path, { branch: "feat", files, ...push(1) });
    const pullRequest = makePullRequest();
    const state = buildGitButtonState({ status, pullRequest, running: null });
    s.loaded("status", status)
      .loaded("pullRequest", { pullRequest, problem: null })
      .expectMount(ShowGitButton({ state: state! }));
    for (const operation of GitOperation.literals) {
      if (operation === "mergePullRequest") continue;
      s.mounted(ShowGitButton, GitButtonAction.PickedItem({ value: operation })).emitted(
        GitButtonEvents.PickedOperation({ operation }),
      );
    }
    const { number, title, baseBranch, headOid } = pullRequest;
    s.mounted(ShowGitButton, GitButtonAction.PickedItem({ value: "mergePullRequest" })).emitted(
      GitButtonEvents.PickedMerge({ merge: { number, title, baseBranch, headOid, method: "squash", auto: false } }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});
