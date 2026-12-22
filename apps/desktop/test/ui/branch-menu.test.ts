import { expect, test } from "bun:test";
import type { GitFileStatus, GitStatus } from "@hiramake/protocol";
import { Effect } from "effect";
import { Menu } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { BranchMenuEvents, BranchMenuNoDeps } from "../../src/renderer/components/app/BranchMenu";
import { conflictedFile, modifiedFile, untrackedFile } from "../../src/renderer/fixtures/git";
import { makeGitStatus } from "./lib/builders";
import { openMenu, pickItem } from "./lib/scene";

test("BranchMenu shows the uncommitted lines, and what can be done with the worktree", () => {
  const path = "/Users/me/hiramake";
  const file = {
    origPath: null,
    staged: null,
    unstaged: "modified",
    stagedAdditions: null,
    stagedDeletions: null,
    binary: false,
  } as const;
  const trigger = HtmlLocator.role("button");
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null });
    // Until git's status is read, there are no counts
    s.expect(trigger)
      .toHaveText("")
      .loaded(
        "status",
        makeGitStatus(path, {
          files: [
            { ...file, path: "a.ts", unstagedAdditions: 5, unstagedDeletions: 1 },
            {
              ...file,
              path: "b.ts",
              staged: "modified",
              stagedAdditions: 2,
              stagedDeletions: 0,
              unstagedAdditions: 3,
              unstagedDeletions: 0,
            },
          ],
        }),
      )
      .expect(trigger)
      .toHaveText("未コミットの変更+10−1コミット可能")
      .expect(HtmlLocator.role("menuitem"))
      .toBeAbsent()
      .childEmit(Menu, "menu", openMenu);
    expect(s.all(HtmlLocator.role("menuitem")).map((item) => Locator.textOf(item))).toEqual([
      "コミット",
      "コミットしてプッシュ",
      "プッシュ",
      "変更2",
      "エディターで開く",
      "ターミナルで開く",
      "パスをコピー",
    ]);
    s.childEmit(Menu, "menu", pickItem("commit"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "commit" }))
      .childEmit(Menu, "menu", pickItem("push"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "push" }))
      .childEmit(Menu, "menu", pickItem("changes"))
      .emitted(BranchMenuEvents.ClickedChanges())
      .childEmit(Menu, "menu", pickItem("editor"))
      .emitted(BranchMenuEvents.ClickedOpenInEditor())
      .childEmit(Menu, "menu", pickItem("terminal"))
      .emitted(BranchMenuEvents.ClickedOpenInTerminal())
      .childEmit(Menu, "menu", pickItem("copy-path"))
      .emitted(BranchMenuEvents.ClickedCopyPath());

    s.loaded("status", makeGitStatus(path)).expect(trigger).toHaveText("変更なし");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("BranchMenu marks changes that can be committed, and offers the commit only then", () => {
  const path = "/Users/me/hiramake";
  const props = { path, connected: true, running: null };
  const trigger = HtmlLocator.role("button");
  const commit = HtmlLocator.role("menuitem", { name: /^コミット(?!して)/ });
  const status = (...files: ReadonlyArray<GitFileStatus>) => makeGitStatus(path, { files });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, props);
    const expectCommit = (label: string, text: string, enabled: boolean) => {
      s.expect(trigger).toHaveText(label).expect(commit).toHaveText(text);
      s.expect(commit).toHaveAttribute("aria-disabled", enabled ? false : "true");
    };
    s.loaded("status", status()).childEmit(Menu, "menu", openMenu);
    expectCommit("変更なし", "コミット", false);

    const changed = status(modifiedFile("a.ts", 2, 0), untrackedFile("b.ts", 3));
    s.loaded("status", changed);
    expectCommit("未コミットの変更+5−0コミット可能", "コミット", true);
    s.props({ ...props, connected: false });
    expectCommit("", "コミット", false);
    s.props({ ...props, running: "commit" }).loaded("status", changed);
    expectCommit("未コミットの変更+5−0コミット中…", "コミット実行中…", false);

    s.props(props).loaded("status", status(modifiedFile("a.ts", 2, 0), conflictedFile("c.ts")));
    expectCommit("未コミットの変更+14−4競合あり", "コミット競合を解決してください", false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("BranchMenu marks a branch with commits to push once there is nothing to commit", () => {
  const path = "/Users/me/hiramake";
  const props = { path, connected: true, running: null };
  const trigger = HtmlLocator.role("button");
  const push = HtmlLocator.role("menuitem", { name: /^プッシュ/ });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, props);
    const expectPush = (overrides: Partial<GitStatus>, label: string, text: string, enabled: boolean) =>
      s
        .loaded("status", makeGitStatus(path, overrides))
        .expect(trigger)
        .toHaveText(label)
        .expect(push)
        .toHaveText(text)
        .expect(push)
        .toHaveAttribute("aria-disabled", enabled ? false : "true");
    s.loaded("status", makeGitStatus(path)).childEmit(Menu, "menu", openMenu);
    expectPush({}, "変更なし", "プッシュ", false);
    expectPush({ push: { remote: "origin", ahead: 0, behind: 0 } }, "変更なし", "プッシュ", false);
    expectPush({ push: { remote: "origin", ahead: 1, behind: 2 } }, "変更なし", "プッシュリモートが 2 件先行", false);
    const ahead = { push: { remote: "origin", ahead: 3, behind: 0 } };
    expectPush(ahead, "変更なしプッシュ可能", "プッシュ↑3", true);
    expectPush(
      { ...ahead, files: [modifiedFile("a.ts", 2, 0)] },
      "未コミットの変更+2−0↑3コミット可能",
      "プッシュ↑3",
      true,
    );
    s.props({ ...props, running: "push" });
    expectPush(ahead, "変更なしプッシュ中…", "プッシュ実行中…", false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("BranchMenu offers the merge into the base branch, and marks it once there is nothing to push", () => {
  const path = "/Users/me/wt/feat";
  const trigger = HtmlLocator.role("button");
  const merge = HtmlLocator.role("menuitem", { name: /にマージ/ });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null });
    const load = (overrides: Partial<GitStatus>) =>
      s.loaded("status", makeGitStatus(path, { branch: "feat", ...overrides }));
    // A project's own folder has no base branch
    load({}).childEmit(Menu, "menu", openMenu).expect(merge).toBeAbsent();
    load({ baseBranch: "main" })
      .expect(trigger)
      .toHaveText("変更なし")
      .expect(merge)
      .toHaveText("main にマージ")
      .expect(merge)
      .toHaveAttribute("aria-disabled", "true");
    const ahead = { baseBranch: "main", commitsAheadOfBase: 2 };
    load({ ...ahead, push: { remote: "origin", ahead: 2, behind: 0 } })
      .expect(trigger)
      .toHaveText("変更なしプッシュ可能")
      .expect(merge)
      .toHaveText("main にマージ2 コミット")
      .expect(merge)
      .toHaveAttribute("aria-disabled", false);
    load(ahead)
      .expect(trigger)
      .toHaveText("変更なしマージ可能")
      .childEmit(Menu, "menu", pickItem("mergeIntoBase"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "mergeIntoBase" }));
    s.props({ path, connected: true, running: "mergeIntoBase" });
    load(ahead).expect(trigger).toHaveText("変更なしマージ中…").expect(merge).toHaveAttribute("aria-disabled", "true");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("BranchMenu offers to take in the base branch, and marks it once nothing else is next", () => {
  const path = "/Users/me/wt/feat";
  const trigger = HtmlLocator.role("button");
  const takeIn = HtmlLocator.role("menuitem", { name: /を取り込む/ });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null });
    const load = (overrides: Partial<GitStatus>) =>
      s.loaded("status", makeGitStatus(path, { branch: "feat", ...overrides }));
    load({}).childEmit(Menu, "menu", openMenu).expect(takeIn).toBeAbsent();
    load({ baseBranch: "main" })
      .expect(takeIn)
      .toHaveText("main を取り込む")
      .expect(takeIn)
      .toHaveAttribute("aria-disabled", "true");
    const behind = { baseBranch: "main", commitsBehindBase: 3 };
    load(behind)
      .expect(trigger)
      .toHaveText("変更なし取り込み可能")
      .expect(takeIn)
      .toHaveText("main を取り込む↓3")
      .expect(takeIn)
      .toHaveAttribute("aria-disabled", false)
      .childEmit(Menu, "menu", pickItem("mergeFromBase"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "mergeFromBase" }));
    load({ ...behind, commitsAheadOfBase: 2 })
      .expect(trigger)
      .toHaveText("変更なし↓3マージ可能");
    const push = { remote: "origin", ahead: 1, behind: 0 };
    load({ ...behind, push })
      .expect(trigger)
      .toHaveText("変更なし↓3プッシュ可能");
    load({ ...behind, push, files: [modifiedFile("a.ts", 2, 0)] })
      .expect(trigger)
      .toHaveText("未コミットの変更+2−0↑1↓3コミット可能")
      .expect(takeIn)
      .toHaveAttribute("aria-disabled", false);
    load({ ...behind, files: [conflictedFile("a.ts")] })
      .expect(takeIn)
      .toHaveAttribute("aria-disabled", "true");
    s.props({ path, connected: true, running: "mergeFromBase" });
    load(behind).expect(trigger).toHaveText("変更なし取り込み中…").expect(takeIn).toHaveText("main を取り込む実行中…");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("BranchMenu offers a pull request, a commit that is pushed at once and a resolution where they apply", () => {
  const path = "/Users/me/wt/feat";
  const item = (name: string | RegExp) => HtmlLocator.role("menuitem", { name });
  const both = item("コミットしてプッシュ");
  const pullRequest = item("PR を作成");
  const resolve = item(/^競合を解決/);
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, { path, connected: true, running: null });
    const load = (overrides: Partial<GitStatus>) =>
      s.loaded("status", makeGitStatus(path, { branch: "feat", ...overrides }));
    const disabled = (value: boolean) => ["aria-disabled", value ? "true" : false] as const;
    const push = { remote: "origin", ahead: 0, behind: 0 };
    const files = [modifiedFile("a.ts", 2, 0)];
    load({ files })
      .childEmit(Menu, "menu", openMenu)
      .expect(both)
      .toHaveAttribute(...disabled(true))
      .expect(pullRequest)
      .toBeAbsent()
      .expect(resolve)
      .toBeAbsent();
    load({ files, push })
      .expect(both)
      .toHaveAttribute(...disabled(false));
    load({ files, push: { ...push, behind: 1 } })
      .expect(both)
      .toHaveAttribute(...disabled(true));

    // With a base branch, what is uncommitted is enough for a pull request, and commits may conflict with that one.
    load({ baseBranch: "main", push })
      .expect(pullRequest)
      .toHaveAttribute(...disabled(true))
      .expect(resolve)
      .toHaveAttribute(...disabled(true));
    load({ baseBranch: "main", files, push })
      .expect(pullRequest)
      .toHaveAttribute(...disabled(false));
    const ahead = { baseBranch: "main", commitsAheadOfBase: 2 };
    load(ahead)
      .expect(pullRequest)
      .toHaveAttribute(...disabled(true))
      .expect(resolve)
      .toHaveText("競合を解決")
      .expect(resolve)
      .toHaveAttribute(...disabled(false))
      .expect(HtmlLocator.role("button"))
      .toHaveText("変更なしマージ可能");
    load({ ...ahead, push })
      .expect(pullRequest)
      .toHaveAttribute(...disabled(false))
      .childEmit(Menu, "menu", pickItem("createPullRequest"))
      .emitted(BranchMenuEvents.PickedGitOperation({ operation: "createPullRequest" }));

    load({ ...ahead, files: [conflictedFile("a.ts"), conflictedFile("b.ts")] })
      .expect(resolve)
      .toHaveText("競合を解決2 件")
      .expect(resolve)
      .toHaveAttribute(...disabled(false))
      .expect(item(/にマージ/))
      .toHaveAttribute(...disabled(true));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("BranchMenu offers running setup when the project has worktree setup configured", () => {
  const path = "/tmp/repo-wt/feat";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(BranchMenuNoDeps, {
      path,
      connected: true,
      running: null,
      hasSetup: true,
      setupRunning: false,
    });
    s.loaded("status", makeGitStatus(path))
      .childEmit(Menu, "menu", openMenu)
      .expect(Locator.text("セットアップを実行"))
      .toExist()
      .childEmit(Menu, "menu", pickItem("run-setup"))
      .emitted(BranchMenuEvents.ClickedRunSetup());
  }).pipe(Effect.scoped, Effect.runSync);
});
