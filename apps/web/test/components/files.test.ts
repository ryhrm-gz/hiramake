import { test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { FilesPanelNoDeps } from "../../src/components/files/FilesPanel";
import { FilesPanelEvents, filesTop } from "../../src/components/files/lib/FilesPanelModel";
import { makeGitStatus, modifiedFile, untrackedFile } from "../../src/fixtures/git";

const path = "/Users/me/wt/feat";
const files = ["README.md", "src/app/App.ts", "src/app/Sidebar.ts", "src/git/Git.ts", "src/index.ts"];
const status = makeGitStatus(path, { files: [modifiedFile("src/git/Git.ts", 4, 1), untrackedFile("README.md", 3)] });

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const search = HtmlLocator.role("searchbox", { name: "Search all files" });
const { EnteredFolder, OpenedFile } = FilesPanelEvents;

const panel = Effect.fnUntraced(function* (location = filesTop) {
  const props = { path, name: "repo", location, connected: true, active: true };
  const s = yield* HtmlScene.make(FilesPanelNoDeps, props);
  s.loaded("files", files).loaded("status", status);
  return { s, props };
});

test("FilesPanel shows a folder at a time, with what has changed, and the way back up", () => {
  Effect.gen(function* () {
    const { s, props } = yield* panel();
    s.expect(button(/^src/))
      .toHaveText(/Has changed files/)
      .expect(button(/^README\.md/))
      .toHaveText(/\+3/)
      .expect(button(/index\.ts/))
      .toBeAbsent()
      .click(button(/^src/))
      .emitted(EnteredFolder({ folder: "src" }));

    s.props({ ...props, location: { folder: "src", at: null, count: 1 } })
      .expect(button(/^app/))
      .toHaveText("app")
      .expect(button(/^index\.ts/))
      .toExist()
      .expect(button("src"))
      .toHaveAttribute("aria-current", "location")
      .click(button("repo"))
      .emitted(EnteredFolder({ folder: "" }));

    // Out of the folder, the user is at it
    s.props({ ...props, location: { folder: "", at: "src", count: 2 } })
      .expect(button(/^src/))
      .toHaveAttribute("aria-current", "true")
      .click(button(/^README\.md/))
      .emitted(OpenedFile({ file: "README.md" }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilesPanel searches all files, from the keyboard too", () => {
  Effect.gen(function* () {
    const { s, props } = yield* panel({ folder: "src/app", at: null, count: 1 });
    s.type(search, "ts")
      .type(search, "gts")
      .expect(button(/^Git\.ts/))
      .toHaveAttribute("aria-current", "true")
      .keydown(search, "Enter")
      .emitted(OpenedFile({ file: "src/git/Git.ts" }));

    s.type(search, "app")
      .expect(button(/^App\.ts/))
      .toHaveAttribute("aria-current", "true")
      .keydown(search, "ArrowDown")
      .expect(button(/^Sidebar\.ts/))
      .toHaveAttribute("aria-current", "true")
      // There is nothing further down, and Enter in an input method only takes its candidate
      .keydown(search, "ArrowDown")
      .keydown(search, "Enter", { composing: true })
      .expectIgnored()
      .keydown(search, "Enter")
      .emitted(OpenedFile({ file: "src/app/Sidebar.ts" }));

    s.type(search, "nonexistent").expect(Locator.text("No matching files")).toExist();
    // Escape goes back to the folder, and so does another one
    s.keydown(search, "Escape")
      .expect(search)
      .toHaveValue("")
      .expect(button(/^Sidebar\.ts/))
      .toExist();
    s.type(search, "git").props({ ...props, location: { folder: "src", at: null, count: 2 } });
    s.expect(search)
      .toHaveValue("")
      .expect(button(/^index\.ts/))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilesPanel goes through a folder with the arrow keys", () => {
  Effect.gen(function* () {
    const { s } = yield* panel({ folder: "src", at: null, count: 1 });
    s.keydown(search, "Enter")
      .keydown(search, "ArrowDown")
      .keydown(search, "ArrowDown")
      .expect(button(/^git/))
      .toHaveAttribute("aria-current", "true")
      .keydown(search, "ArrowUp")
      .keydown(search, "Enter")
      .emitted(EnteredFolder({ folder: "src/app" }));
  }).pipe(Effect.scoped, Effect.runSync);
});
