import { expect, test } from "bun:test";
import type { FileContent } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { FilesPanelNoDeps } from "../../src/components/files/FilesPanel";
import { FileTree, FileTreeEvents } from "../../src/components/files/FileTree";
import { FileLines } from "../../src/components/files/FileView";
import { childProps, hasChild } from "./lib/scene";

test("FileTree opens folders, finds files by name, and reports the one picked", () => {
  const files = ["README.md", "src/app/App.ts", "src/app/Sidebar.ts", "src/index.ts"];
  const button = (name: RegExp) => HtmlLocator.role("button", { name });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FileTree, { files, selected: "README.md" });
    s.expect(button(/README\.md/))
      .toHaveAttribute("aria-current", "true")
      .expect(button(/index\.ts/))
      .toBeAbsent()
      .click(button(/^src/))
      .expect(button(/index\.ts/))
      .toExist()
      .expect(button(/App\.ts/))
      .toBeAbsent()
      .click(button(/^app/))
      .click(button(/App\.ts/))
      .emitted(FileTreeEvents.SelectedFile({ file: "src/app/App.ts" }))
      .click(button(/^src/))
      .expect(button(/App\.ts/))
      .toBeAbsent();

    const filter = HtmlLocator.role("searchbox", { name: "Filter files" });
    s.type(filter, "side")
      .expect(button(/Sidebar\.ts/))
      .toExist()
      .expect(button(/README\.md/))
      .toBeAbsent()
      .type(filter, "nonexistent")
      .expect(Locator.text("No matching files"))
      .toExist()
      // A folder pressed under a filter, which has them all open, is as it was afterwards
      .type(filter, "index")
      .click(button(/^src/))
      .type(filter, "")
      .expect(button(/index\.ts/))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilesPanel lists a worktree's files and shows the picked one's content", () => {
  const path = "/Users/me/wt/feat";
  const content = (file: string, overrides: Partial<FileContent> = {}): FileContent => ({
    file,
    content: "",
    binary: false,
    truncated: false,
    image: null,
    ...overrides,
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FilesPanelNoDeps, { path, connected: true, active: true });
    s.loaded("files", ["README.md", "logo.png", "src/index.ts"])
      .expect(Locator.text("Select a file to view its contents."))
      .toExist()
      .childEmit(FileTree, "file-tree", FileTreeEvents.SelectedFile({ file: "src/index.ts" }))
      .loaded("content", content("src/index.ts", { content: "const a = 1\nconst b = 2\n", truncated: true }))
      .expect(Locator.text("File is too large; showing only the first 512 KB."))
      .toExist();
    expect(childProps(s, FileLines)).toEqual({ file: "src/index.ts", content: "const a = 1\nconst b = 2\n" });
    expect(childProps(s, FileTree).selected).toBe("src/index.ts");

    s.childEmit(FileTree, "file-tree", FileTreeEvents.SelectedFile({ file: "logo.png" }))
      .loaded("content", content("logo.png", { binary: true }))
      .expect(Locator.text("Binary file contents cannot be displayed."))
      .toExist()
      .loadFailed("content", new CommandError({ message: "ファイルが見つかりません: logo.png" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/logo\.png/)
      .click(HtmlLocator.role("button", { name: "Copy file path" }))
      .expectExact(CopyText);
    expect(s.pending[0]?.command.args).toEqual({ text: "logo.png" });
    s.resolve(CopyText, { text: "logo.png" }).resolve(ShowToast, Component.noop);

    s.click(HtmlLocator.role("button", { name: "File tree" }));
    expect(hasChild(s, FileTree)).toBe(false);

    // The tree stays bound while the panel is off screen, so its filter and open folders survive
    s.props({ path, connected: true, active: false }).expectBound({ tree: { key: "file-tree" } });
  }).pipe(Effect.scoped, Effect.runSync);
});
