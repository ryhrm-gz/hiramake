import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { NameText } from "../../src/components/kit/NameText";
import { CommandError } from "../../src/services/Commands";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { makeGitStatus, modifiedFile, untrackedFile } from "../../src/fixtures/git";
import { childProps } from "./lib/scene";

test("WorktreeBranch shows what is checked out and the uncommitted lines, and nothing for a folder without a branch", () => {
  const path = "/Users/me/hiramake";
  const homeDir = "/Users/me";
  const props = { path, naming: false, homeDir, connected: true };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(WorktreeBranchNoDeps, { ...props, branch: "feat/login" });
    // Until git's status is read, the branch the server reported
    expect(childProps(s, NameText)).toEqual({ text: "feat/login", naming: false });
    s.expect(Locator.attr("title", "feat/login\n~/hiramake"))
      .toExist()
      .loaded("status", makeGitStatus(path, { branch: "feat/renamed" }));
    expect(childProps(s, NameText).text).toBe("feat/renamed");
    s.expect(Locator.text("+0"))
      .toBeAbsent()
      .loaded("status", makeGitStatus(path, { files: [modifiedFile("a.ts", 5, 2), untrackedFile("b.ts", 3)] }))
      .expect(Locator.text("+8"))
      .toExist()
      .expect(Locator.text("-2"))
      .toExist()
      .loaded("status", makeGitStatus(path, { branch: null, detached: true }));
    expect(childProps(s, NameText).text).toBe("HEAD 0123456");

    const folder = yield* HtmlScene.make(WorktreeBranchNoDeps, { ...props, branch: null });
    folder
      .loadFailed("status", new CommandError({ message: "Git リポジトリではありません" }))
      .expect(HtmlLocator.role("img", { name: "ブランチ" }))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});
