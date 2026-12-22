import { test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { CommandError } from "../../src/renderer/services/Commands";
import { WorktreeBranchNoDeps } from "../../src/renderer/components/git/WorktreeBranch";
import { PrimaryBranchMarkNoDeps } from "../../src/renderer/components/git/PrimaryBranchMark";
import { WorktreeGitBadgeNoDeps } from "../../src/renderer/components/git/WorktreeGitBadge";
import { makeGitStatus } from "./lib/builders";

test("WorktreeBranch shows what is checked out, and nothing for a folder without a branch", () => {
  const path = "/Users/me/hiramake";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeBranchNoDeps, { path, branch: "feat/login", connected: true });
    // Until git's status is read, the branch the server reported
    s.expect(Locator.text("feat/login"))
      .toExist()
      .loaded("status", makeGitStatus(path, { branch: "feat/renamed" }))
      .expect(Locator.text("feat/renamed"))
      .toExist()
      .loaded("status", makeGitStatus(path, { branch: null, detached: true }))
      .expect(Locator.text("HEAD 0123456"))
      .toExist();

    const folder = yield* HtmlScene.make(WorktreeBranchNoDeps, { path, branch: null, connected: true });
    folder
      .loadFailed("status", new CommandError({ message: "Git リポジトリではありません" }))
      .expect(HtmlLocator.role("img", { name: "ブランチ" }))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("WorktreeGitBadgeNoDeps renders clean vs dirty change count and upstream ahead/behind", () => {
  const clean = makeGitStatus("/Users/me/hiramake");
  const dirty = makeGitStatus("/Users/me/hiramake", {
    upstream: "origin/main",
    ahead: 2,
    behind: 1,
    files: [
      {
        path: "src/a.ts",
        origPath: null,
        staged: "modified",
        unstaged: null,
        stagedAdditions: 3,
        stagedDeletions: 1,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "src/b.ts",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
    ],
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeGitBadgeNoDeps, {
      path: "/Users/me/hiramake",
      connected: true,
    });
    s.loaded("status", clean)
      .expect(Locator.testId("git-changes-badge"))
      .toBeAbsent()
      .expect(Locator.testId("git-ahead-behind"))
      .toBeAbsent()
      .loaded("status", dirty)
      .expect(Locator.testId("git-changes-badge"))
      .toHaveText("2")
      .expect(Locator.testId("git-ahead-behind"))
      .toHaveText("↑2 ↓1")
      .loaded(
        "status",
        makeGitStatus("/Users/me/hiramake", {
          files: dirty.files,
          totalFiles: 750,
          filesTruncated: true,
        }),
      )
      .expect(Locator.testId("git-changes-badge"))
      .toHaveText("750");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("PrimaryBranchMarkNoDeps marks only the primary branch", () => {
  const path = "/Users/me/hiramake";
  const mark = HtmlLocator.role("img", { name: "プライマリブランチ" });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PrimaryBranchMarkNoDeps, { path, branch: "main", connected: true });
    s.loaded("status", makeGitStatus(path, { primaryBranch: "main" }))
      .expect(mark)
      .toExist()
      .props({ path, branch: "develop", connected: true })
      .expect(mark)
      .toBeAbsent()
      .loaded("status", makeGitStatus(path))
      .expect(mark)
      .toBeAbsent()
      .props({ path, branch: null, connected: true })
      .expect(mark)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});
