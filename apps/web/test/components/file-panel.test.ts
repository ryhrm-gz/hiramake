import { expect, test } from "bun:test";
import type { FileContent, GitFileDiff } from "@hiramake/protocol";
import { CommentFormAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { LinesComment, LinesCommentEvents } from "../../src/components/comment/LinesComment";
import { ShowCommentForm } from "../../src/components/comment/lib/ShowCommentForm";
import { SelectionComment } from "../../src/components/comment/SelectionComment";
import { FileImage } from "../../src/components/files/FileImage";
import { FileLines, FileLinesEvents } from "../../src/components/files/FileLines";
import { FileMarkdown, FileMarkdownEvents } from "../../src/components/files/FileMarkdown";
import { FilePanelNoDeps } from "../../src/components/files/FilePanel";
import { KeepScroll } from "../../src/components/files/lib/KeepScroll";
import { FilePanelEvents } from "../../src/components/files/lib/FilePanelModel";
import { makeGitStatus, modifiedFile, untrackedFile } from "../../src/fixtures/git";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { childProps, hasChild } from "./lib/scene";

const path = "/Users/me/wt/feat";
const button = (name: string | RegExp) => HtmlLocator.role("button", { name });

const content = (file: string, overrides: Partial<Omit<FileContent, "file">> = {}): FileContent => ({
  file,
  content: "",
  binary: false,
  truncated: false,
  image: null,
  ...overrides,
});

const open = (file: string) => ({ path, file, connected: true, active: true, composer: "t1", target: null });

/** The panel on the file `value`, which has not changed. */
const opened = Effect.fnUntraced(function* (
  value: FileContent,
  props: Component.Props<typeof FilePanelNoDeps> = open(value.file),
) {
  const s = yield* HtmlScene.make(FilePanelNoDeps, props);
  return s.loaded("content", value).loaded("status", makeGitStatus(path));
});

const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");
const pick = (line: number, extend = false) => FileLinesEvents.Picked({ line, extend });

test("FilePanel shows a file's lines with what has changed in them", () => {
  const file = "src/index.ts";
  const value = content(file, { content: "const a = 1\nconst b = 2\n", truncated: true });
  const diff: GitFileDiff = { file, scope: "uncommitted", patch: "@@ -1 +1,2 @@", binary: false, truncated: false };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FilePanelNoDeps, open(file));
    s.loaded("content", value)
      .loaded("status", makeGitStatus(path, { files: [modifiedFile(file, 1, 0)] }))
      .loaded("diff", diff)
      .expect(Locator.text("File is too large; showing only the first 512 KB."))
      .toExist()
      .expect(button("Show source"))
      .toBeAbsent();
    expect(childProps(s, FileLines)).toEqual({ content: value, diff, untracked: false, picked: null, scrollTo: null });
  }).pipe(Effect.scoped, Effect.runSync);

  // All of a file that git doesn't know is new, so there is no diff to read
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FilePanelNoDeps, open(file));
    s.loaded("content", value).loaded("status", makeGitStatus(path, { files: [untrackedFile(file, 2)] }));
    expect(childProps(s, FileLines)).toMatchObject({ diff: null, untracked: true });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("lines are picked by their numbers, with Shift up to another, and commented on", () => {
  const file = "src/index.ts";
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: lines(9) }));
    const press = (event: typeof FileLinesEvents.Type) => s.childEmit(FileLines, "lines", event);
    const picked = () => childProps(s, FileLines).picked;
    expect(hasChild(s, LinesComment)).toBe(false);

    press(pick(4));
    expect(picked()).toEqual({ from: 4, to: 4 });
    press(pick(6, true));
    expect(picked()).toEqual({ from: 4, to: 6 });
    // From the line that was picked first, also to one above it
    press(pick(2, true));
    expect(childProps(s, LinesComment)).toEqual({
      from: 2,
      to: 4,
      passage: "src/index.ts:2-4\nline 2\nline 3\nline 4",
      composer: "t1",
    });
    const comment = { passage: "src/index.ts:2-4\nline 2", comment: "Why?", send: false };
    s.childEmit(LinesComment, "lines-comment", LinesCommentEvents.Commented(comment)).emitted(
      FilePanelEvents.Commented(comment),
    );
    expect(picked()).toBeNull();

    // A press on the same number, or on the code, gives them up
    press(pick(3));
    press(pick(3));
    expect(picked()).toBeNull();
    press(pick(3));
    press(FileLinesEvents.PressedCode());
    expect(picked()).toBeNull();

    // Without a composer there is nowhere to write
    press(pick(3));
    s.props({ ...open(file), composer: null });
    expect([hasChild(s, LinesComment), hasChild(s, SelectionComment)]).toEqual([false, false]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilePanel goes to the lines it is opened at, and comes back to where it was from another tab", () => {
  const file = "docs/guide.md";
  const at = (from: number, count: number) => ({ ...open(file), target: { from, to: from + 1, count } });
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: lines(90) }), at(30, 1));
    const shown = () => childProps(s, FileLines);
    // As text, though it could be laid out
    expect(shown()).toMatchObject({
      picked: { from: 30, to: 31 },
      scrollTo: { target: { index: 29 }, align: "center" },
    });
    const first = shown().scrollTo;
    s.props(at(30, 2));
    expect(shown().scrollTo).toMatchObject({ target: { index: 29 } });
    expect(shown().scrollTo).not.toEqual(first);

    s.childEmit(FileLines, "lines", FileLinesEvents.Scrolled({ place: { index: 50, offset: 7 } }));
    s.props({ ...at(30, 2), active: false }).props(at(30, 2));
    s.loaded("content", content(file, { content: lines(90) })).loaded("status", makeGitStatus(path));
    expect(shown().scrollTo).toMatchObject({ target: { index: 50, offset: 7 }, align: "start" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilePanel lays Markdown out, opens the files it names, and shows its source", () => {
  const file = "docs/guide.md";
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: "# Guide\n" }));
    s.loaded("files", [file, "src/a.ts"]).expectMount(KeepScroll({ top: 0, line: 1 }));
    expect(childProps(s, FileMarkdown)).toEqual({ root: path, file, text: "# Guide\n", files: [file, "src/a.ts"] });
    const reference = { file: "src/a.ts", lines: { from: 2, to: 2 } };
    s.childEmit(FileMarkdown, "markdown", FileMarkdownEvents.OpenedFile(reference)).emitted(
      FilePanelEvents.OpenedFile(reference),
    );
    s.click(button("Show source"));
    expect([hasChild(s, FileMarkdown), hasChild(s, FileLines)]).toEqual([false, true]);
    s.expect(button("Show source")).toHaveAttribute("aria-pressed", "true").click(button("Show source"));
    expect(hasChild(s, FileMarkdown)).toBe(true);
    s.loaded("files", [file]).expectMount(KeepScroll({ top: 0, line: 1 }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilePanel syncs scroll position between Markdown preview and source", () => {
  const file = "docs/guide.md";
  const body = lines(80);
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: body }));
    s.loaded("files", [file]);

    // Scrolling in preview updates both previewTop and the synced source line.
    s.mounted(KeepScroll, { top: 240, line: 18 });
    s.expectMount(KeepScroll({ top: 240, line: 18 }));

    // Returning from another tab restores the exact pixel offset in preview.
    s.props({ ...open(file), active: false }).props(open(file));
    s.loaded("content", content(file, { content: body }))
      .loaded("status", makeGitStatus(path))
      .loaded("files", [file]);
    s.expectMount(KeepScroll({ top: 240, line: 18 }));

    // Toggling to source scrolls to the line seen at the top of the preview.
    s.click(button("Show source"));
    expect(childProps(s, FileLines).scrollTo).toMatchObject({ target: { index: 17, offset: 0 }, align: "start" });

    // Scrolling in source clears previewTop so returning to preview jumps to the new line.
    s.childEmit(FileLines, "lines", FileLinesEvents.Scrolled({ place: { index: 49, offset: 5 } }));
    s.click(button("Show source"));
    s.loaded("files", [file]).expectMount(KeepScroll({ top: null, line: 50 }));
  }).pipe(Effect.scoped, Effect.runSync);

  // Opening a Markdown file at a target line and switching to preview jumps to that line.
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: body }), {
      ...open(file),
      target: { from: 30, to: 31, count: 1 },
    });
    s.click(button("Show source"));
    s.loaded("files", [file]).expectMount(KeepScroll({ top: null, line: 30 }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilePanel draws pictures, and tells what it can't show", () => {
  Effect.gen(function* () {
    const url = "data:image/png;base64,AAAA";
    const s = yield* opened(content("logo.png", { binary: true, image: url }));
    expect(childProps(s, FileImage)).toEqual({ file: "logo.png", url, size: 3 });
    // There is no text behind it
    s.expect(button("Show source")).toBeAbsent();

    s.loaded("content", content("logo.png", { binary: true }))
      .expect(Locator.text("Binary file contents cannot be displayed."))
      .toExist()
      .loaded("content", content("logo.png"))
      .expect(Locator.text("Empty file."))
      .toExist()
      .loadFailed("content", new CommandError({ message: "File not found: logo.png" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/logo\.png/);
  }).pipe(Effect.scoped, Effect.runSync);

  Effect.gen(function* () {
    const s = yield* opened(content("logo.svg", { content: "<svg/>" }));
    expect(childProps(s, FileImage)).toMatchObject({ url: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E", size: 6 });
    s.click(button("Show source"));
    expect(hasChild(s, FileLines)).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilePanel copies the file's path, and shows it in the list", () => {
  Effect.gen(function* () {
    const s = yield* opened(content("src/a.ts"));
    s.click(button("Copy file path")).expectExact(CopyText.make({ text: "src/a.ts" }));
    s.resolve(CopyText, { text: "src/a.ts" }).resolve(ShowToast, Component.noop);
    s.click(button("Open folder in the list")).emitted(FilePanelEvents.ShownInList());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FileLines marks what has changed, and reports what is pressed", () => {
  const value = content("a.ts", { content: lines(3) });
  const patch = ["@@ -1,2 +1,3 @@", " line 1", "-old", "+line 2", "+line 3", ""].join("\n");
  const diff: GitFileDiff = { file: "a.ts", scope: "uncommitted", patch, binary: false, truncated: false };
  const marks = (color: string) => Locator.className(color);
  Effect.gen(function* () {
    const props = { content: value, diff, untracked: false, picked: null, scrollTo: null };
    const s = yield* HtmlScene.make(FileLines, props);
    s.expect(marks("bg-ye")).toHaveCount(1).expect(marks("bg-gr")).toHaveCount(1);
    s.click(button("Select line 2")).emitted(FileLinesEvents.Picked({ line: 2, extend: false }));
    s.props({ ...props, picked: { from: 2, to: 3 } })
      .expect(button("Select line 3"))
      .toHaveAttribute("aria-pressed", "true")
      .expect(button("Select line 1"))
      .toHaveAttribute("aria-pressed", "false");
    s.props({ ...props, diff: null, untracked: true })
      .expect(marks("bg-gr"))
      .toHaveCount(3);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FileMarkdown opens the files that it names, from its own folder", () => {
  const files = ["README.md", "docs/README.md", "docs/guide.md", "src/a.ts"];
  const text = "See [the overview](README.md), `src/a.ts:3-4` and [`bun`](https://bun.sh). `other.ts` is gone.";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FileMarkdown, { root: path, file: "docs/guide.md", text, files });
    s.click(button("the overview"))
      .emitted(FileMarkdownEvents.OpenedFile({ file: "docs/README.md", lines: null }))
      .click(button("src/a.ts:3-4"))
      .emitted(FileMarkdownEvents.OpenedFile({ file: "src/a.ts", lines: { from: 3, to: 4 } }))
      .expect(button("other.ts"))
      .toBeAbsent()
      .expect(HtmlLocator.role("link", { name: "bun" }))
      .toHaveAttribute("href", "https://bun.sh");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FileMarkdown separates YAML frontmatter and marks blocks with source line positions", () => {
  const text = [
    "---",
    "name: draw-icons",
    "tags: [svg, design]",
    "metadata:",
    "  homepage: https://example.com",
    "---",
    "",
    "# Heading",
    "",
    "Body paragraph.",
  ].join("\n");
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FileMarkdown, { root: path, file: "SKILL.md", text, files: ["SKILL.md"] });
    const fm = Locator.testId("markdown-frontmatter");
    s.expect(fm)
      .toExist()
      .expect(fm)
      .toHaveAttribute("data-source-line", "1")
      .expect(fm)
      .toHaveAttribute("data-source-line-end", "6")
      .expect(fm)
      .toHaveText(/draw-icons/)
      .expect(fm)
      .toHaveText(/svg/)
      .expect(fm)
      .toHaveText(/https:\/\/example\.com/)
      .expect(Locator.tag("h1"))
      .toHaveAttribute("data-source-line", "8")
      .expect(Locator.tag("h1"))
      .toHaveAttribute("data-source-line-end", "8")
      .expect(Locator.tag("p"))
      .toHaveAttribute("data-source-line", "10")
      .expect(Locator.tag("p"))
      .toHaveAttribute("data-source-line-end", "10");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("LinesComment opens the form for its lines, and reports what is submitted", () => {
  const props = { from: 12, to: 14, passage: "a.ts:12-14\na\nb\nc", composer: "t1" };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(LinesComment, props);
    const submitted = CommentFormAction.Submitted({ comment: "Why?", send: true });
    s.click(button("Comment on lines 12–14"))
      .mounted(ShowCommentForm, submitted)
      .emitted(LinesCommentEvents.Commented({ passage: props.passage, comment: "Why?", send: true }));
    s.props({ ...props, to: 12 })
      .expect(button("Comment on line 12"))
      .toHaveAttribute("aria-expanded", "false");
  }).pipe(Effect.scoped, Effect.runSync);
});
