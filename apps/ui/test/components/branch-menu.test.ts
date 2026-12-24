import { expect, test } from "bun:test";
import type { GitStatus } from "@hiramake/protocol";
import { BranchMenuAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { BranchMenuEvents, BranchMenuNoDeps, buildBranchMenuState } from "../../src/components/app/BranchMenu";
import { ShowBranchMenu } from "../../src/components/app/lib/windowParts";
import { GIT_OPERATION_LABELS, GitOperation } from "../../src/components/git/lib/gitOperations";
import { conflictedFile, modifiedFile, untrackedFile } from "../../src/fixtures/git";
import { makeGitStatus } from "./lib/builders";

const path = "/Users/me/wt/feat";

type Options = Partial<Omit<Parameters<typeof buildBranchMenuState>[0], "status">>;

const base = { connected: true, running: null, hasSetup: false, setupRunning: false } as const;

/** The menu of a worktree with this git status; null while it is not read. */
const menuOf = (status: Partial<GitStatus> | null, options: Options = {}) => {
  const state = buildBranchMenuState({
    ...base,
    ...options,
    status: status === null ? null : makeGitStatus(path, { branch: "feat", ...status }),
  });
  const item = (value: string) => [...state.git, ...state.others].find((candidate) => candidate.value === value);
  return {
    state,
    item,
    /** What the button says after the lines. */
    says: [...state.counts, state.running ?? state.next?.label].filter((text) => text !== undefined),
    enabled: (operation: GitOperation) => item(operation)?.disabled === false,
    /** The item as it reads, with its note. */
    reads: (operation: GitOperation) => {
      const found = item(operation);
      return found === undefined ? undefined : `${found.label}${found.note === null ? "" : ` ${found.note}`}`;
    },
  };
};

test("the branch's menu counts the uncommitted lines, once git's status is read", () => {
  expect(menuOf(null).state).toMatchObject({ lines: null, counts: [], next: null });
  expect(menuOf({}).state).toMatchObject({ lines: { files: 0, additions: 0, deletions: 0 }, next: null });

  const file = { ...modifiedFile("b.ts", 3, 0), staged: "modified", stagedAdditions: 2, stagedDeletions: 0 } as const;
  const { state } = menuOf({ files: [modifiedFile("a.ts", 5, 1), file] });
  expect(state.lines).toEqual({ files: 2, additions: 10, deletions: 1 });
  expect(state.git.map(({ label }) => label)).toEqual(["コミット", "コミットしてプッシュ", "プッシュ"]);
  expect(state.others.map(({ label, note }) => [label, note])).toEqual([
    ["変更", "2"],
    ["エディターで開く", null],
    ["ターミナルで開く", null],
    ["パスをコピー", null],
  ]);
});

test("the branch's menu marks changes that can be committed, and offers the commit only then", () => {
  expect(menuOf({}).enabled("commit")).toBe(false);

  const changed = { files: [modifiedFile("a.ts", 2, 0), untrackedFile("b.ts", 3)] };
  const menu = menuOf(changed);
  expect(menu.state.next).toEqual({ value: "commit", label: "コミット可能", conflict: false });
  expect(menu.enabled("commit")).toBe(true);
  expect(menuOf(changed, { connected: false }).enabled("commit")).toBe(false);

  const running = menuOf(changed, { running: "commit" });
  expect(running.says).toEqual(["コミット中…"]);
  expect(running.reads("commit")).toBe("コミット 実行中…");
  expect(running.enabled("commit")).toBe(false);

  const conflicted = menuOf({ files: [modifiedFile("a.ts", 2, 0), conflictedFile("c.ts")] });
  expect(conflicted.state.next).toEqual({ value: "resolveConflicts", label: "競合あり", conflict: true });
  expect(conflicted.reads("commit")).toBe("コミット 競合を解決してください");
  expect(conflicted.enabled("commit")).toBe(false);
});

test("the branch's menu marks commits to push once there is nothing to commit", () => {
  const push = (ahead: number, behind: number) => ({ push: { remote: "origin", ahead, behind } });
  for (const [status, reads] of [
    [{}, "プッシュ"],
    [push(0, 0), "プッシュ"],
    [push(1, 2), "プッシュ リモートが 2 件先行"],
  ] as const) {
    const menu = menuOf(status);
    expect(menu.says).toEqual([]);
    expect(menu.reads("push")).toBe(reads);
    expect(menu.enabled("push")).toBe(false);
  }

  const ahead = menuOf(push(3, 0));
  expect(ahead.says).toEqual(["プッシュ可能"]);
  expect(ahead.reads("push")).toBe("プッシュ ↑3");
  expect(ahead.enabled("push")).toBe(true);
  const both = menuOf({ ...push(3, 0), files: [modifiedFile("a.ts", 2, 0)] });
  expect(both.says).toEqual(["↑3", "コミット可能"]);
  expect(both.enabled("push")).toBe(true);
  expect(menuOf(push(3, 0), { running: "push" }).says).toEqual(["プッシュ中…"]);
});

test("the branch's menu offers the merge into the base branch, and marks it once there is nothing to push", () => {
  // A project's own folder has no base branch
  expect(menuOf({}).item("mergeIntoBase")).toBeUndefined();
  const even = menuOf({ baseBranch: "main" });
  expect(even.says).toEqual([]);
  expect(even.reads("mergeIntoBase")).toBe("main にマージ");
  expect(even.enabled("mergeIntoBase")).toBe(false);

  const ahead = { baseBranch: "main", commitsAheadOfBase: 2 };
  const unpushed = menuOf({ ...ahead, push: { remote: "origin", ahead: 2, behind: 0 } });
  expect(unpushed.says).toEqual(["プッシュ可能"]);
  expect(unpushed.reads("mergeIntoBase")).toBe("main にマージ 2 コミット");
  expect(unpushed.enabled("mergeIntoBase")).toBe(true);
  expect(menuOf(ahead).says).toEqual(["マージ可能"]);
  const running = menuOf(ahead, { running: "mergeIntoBase" });
  expect(running.says).toEqual(["マージ中…"]);
  expect(running.enabled("mergeIntoBase")).toBe(false);
});

test("the branch's menu offers to take in the base branch, and marks it once nothing else is next", () => {
  expect(menuOf({}).item("mergeFromBase")).toBeUndefined();
  expect(menuOf({ baseBranch: "main" }).reads("mergeFromBase")).toBe("main を取り込む");
  expect(menuOf({ baseBranch: "main" }).enabled("mergeFromBase")).toBe(false);

  const behind = { baseBranch: "main", commitsBehindBase: 3 };
  expect(menuOf(behind).says).toEqual(["取り込み可能"]);
  expect(menuOf(behind).reads("mergeFromBase")).toBe("main を取り込む ↓3");
  expect(menuOf(behind).enabled("mergeFromBase")).toBe(true);
  expect(menuOf({ ...behind, commitsAheadOfBase: 2 }).says).toEqual(["↓3", "マージ可能"]);
  const push = { remote: "origin", ahead: 1, behind: 0 };
  expect(menuOf({ ...behind, push }).says).toEqual(["↓3", "プッシュ可能"]);
  const changed = menuOf({ ...behind, push, files: [modifiedFile("a.ts", 2, 0)] });
  expect(changed.says).toEqual(["↑1", "↓3", "コミット可能"]);
  expect(changed.enabled("mergeFromBase")).toBe(true);
  expect(menuOf({ ...behind, files: [conflictedFile("a.ts")] }).enabled("mergeFromBase")).toBe(false);
  expect(menuOf(behind, { running: "mergeFromBase" }).says).toEqual(["取り込み中…"]);
});

test("the branch's menu offers a pull request, a commit that is pushed at once and a resolution where they apply", () => {
  const push = { remote: "origin", ahead: 0, behind: 0 };
  const files = [modifiedFile("a.ts", 2, 0)];
  const noBase = menuOf({ files });
  expect(noBase.enabled("commitAndPush")).toBe(false);
  expect(noBase.item("createPullRequest")).toBeUndefined();
  expect(noBase.item("resolveConflicts")).toBeUndefined();
  expect(menuOf({ files, push }).enabled("commitAndPush")).toBe(true);
  expect(menuOf({ files, push: { ...push, behind: 1 } }).enabled("commitAndPush")).toBe(false);

  // With a base branch, what is uncommitted is enough for a pull request, and commits may conflict with that one.
  const even = menuOf({ baseBranch: "main", push });
  expect(even.enabled("createPullRequest")).toBe(false);
  expect(even.enabled("resolveConflicts")).toBe(false);
  expect(menuOf({ baseBranch: "main", files, push }).enabled("createPullRequest")).toBe(true);
  const ahead = { baseBranch: "main", commitsAheadOfBase: 2 };
  expect(menuOf(ahead).enabled("createPullRequest")).toBe(false);
  expect(menuOf(ahead).reads("resolveConflicts")).toBe(GIT_OPERATION_LABELS.resolveConflicts);
  expect(menuOf(ahead).enabled("resolveConflicts")).toBe(true);
  expect(menuOf({ ...ahead, push }).enabled("createPullRequest")).toBe(true);

  const conflicted = menuOf({ ...ahead, files: [conflictedFile("a.ts"), conflictedFile("b.ts")] });
  expect(conflicted.reads("resolveConflicts")).toBe("競合を解決 2 件");
  expect(conflicted.enabled("resolveConflicts")).toBe(true);
  expect(conflicted.enabled("mergeIntoBase")).toBe(false);
});

test("the branch's menu offers the setup where the project has one", () => {
  expect(menuOf({}).item("run-setup")).toBeUndefined();
  expect(menuOf({}, { hasSetup: true }).item("run-setup")).toMatchObject({ note: null, disabled: false });
  expect(menuOf({}, { hasSetup: true, setupRunning: true }).item("run-setup")).toMatchObject({
    note: "実行中…",
    disabled: true,
  });
});

test("BranchMenu has the app show its menu, and reports what is picked in it", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null, hasSetup: true });
    const status = makeGitStatus(path, { baseBranch: "main" });
    s.loaded("status", status).expectMount(
      ShowBranchMenu({ state: buildBranchMenuState({ ...base, hasSetup: true, status }) }),
    );
    const pick = (value: string) => s.mounted(ShowBranchMenu, BranchMenuAction.PickedItem({ value }));
    for (const operation of GitOperation.literals) {
      pick(operation).emitted(BranchMenuEvents.PickedGitOperation({ operation }));
    }
    pick("run-setup").emitted(BranchMenuEvents.ClickedRunSetup());
    pick("changes").emitted(BranchMenuEvents.ClickedChanges());
    pick("editor").emitted(BranchMenuEvents.ClickedOpenInEditor());
    pick("terminal").emitted(BranchMenuEvents.ClickedOpenInTerminal());
    pick("copy-path").emitted(BranchMenuEvents.ClickedCopyPath());
  }).pipe(Effect.scoped, Effect.runSync);
});
