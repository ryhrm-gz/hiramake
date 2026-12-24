import { test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { CommandError } from "../../src/services/Commands";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { makeGitStatus } from "./lib/builders";

test("WorktreeBranch shows what is checked out, and nothing for a folder without a branch", () => {
  const path = "/Users/me/hiramake";
  const homeDir = "/Users/me";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeBranchNoDeps, { path, branch: "feat/login", homeDir, connected: true });
    // Until git's status is read, the branch the server reported
    s.expect(Locator.text("feat/login"))
      .toExist()
      .expect(Locator.attr("title", "feat/login\n~/hiramake"))
      .toExist()
      .loaded("status", makeGitStatus(path, { branch: "feat/renamed" }))
      .expect(Locator.text("feat/renamed"))
      .toExist()
      .loaded("status", makeGitStatus(path, { branch: null, detached: true }))
      .expect(Locator.text("HEAD 0123456"))
      .toExist();

    const folder = yield* HtmlScene.make(WorktreeBranchNoDeps, { path, branch: null, homeDir, connected: true });
    folder
      .loadFailed("status", new CommandError({ message: "Git リポジトリではありません" }))
      .expect(HtmlLocator.role("img", { name: "ブランチ" }))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});
