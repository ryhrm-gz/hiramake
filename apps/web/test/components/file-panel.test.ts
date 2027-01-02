import { expect, test } from "bun:test";
import type { FileContent, GitFileDiff } from "@hiramake/protocol";
import { CommentFormAction } from "@hiramake/protocol/window";
import { Effect, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { FollowLines } from "../../src/components/comment/lib/FollowLines";
import { ShowCommentForm } from "../../src/components/comment/lib/ShowCommentForm";
import { LinesComment, LinesCommentEvents } from "../../src/components/comment/LinesComment";
import { SelectionComment } from "../../src/components/comment/SelectionComment";
import { FollowLineDrag, LineDragEvent } from "../../src/components/code/lib/FollowLineDrag";
import { FileImage } from "../../src/components/files/FileImage";
import { FileLines, FileLinesEvents } from "../../src/components/files/FileLines";
import { FileMarkdown, FileMarkdownEvents, resolveLocalImage } from "../../src/components/files/FileMarkdown";
import { FilePanelNoDeps } from "../../src/components/files/FilePanel";
import { MarkdownImage } from "../../src/components/files/MarkdownImage";
import { renderMarkdown } from "../../src/components/thread/MarkdownView";
import { KeepScroll } from "../../src/components/files/lib/KeepScroll";
import { FilePanelEvents } from "../../src/components/files/lib/FilePanelModel";
import { makeGitStatus, modifiedFile, untrackedFile } from "../../src/fixtures/git";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { childProps, hasChild, mountArgs } from "./lib/scene";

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
    expect(childProps(s, FileLines)).toMatchObject({
      content: value,
      diff,
      untracked: false,
      picked: null,
      canComment: true,
      scrollTo: null,
    });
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
    expect(childProps(s, LinesComment)).toMatchObject({
      from: 2,
      to: 4,
      passage: "src/index.ts:2-4\nline 2\nline 3\nline 4",
      composer: "t1",
      viewportId: childProps(s, FileLines).viewportId,
      open: false,
      dragging: false,
    });
    // Opening from the pill keeps lines picked if the form is dismissed
    s.childEmit(LinesComment, "lines-comment", LinesCommentEvents.Opened());
    expect(childProps(s, LinesComment).open).toBe(true);
    // Pressing code while the form is open leaves picked lines intact
    press(FileLinesEvents.PressedCode());
    expect(picked()).toEqual({ from: 2, to: 4 });
    s.childEmit(LinesComment, "lines-comment", LinesCommentEvents.Closed());
    expect(picked()).toEqual({ from: 2, to: 4 });
    expect(childProps(s, LinesComment).open).toBe(false);

    // Clearing from the pill drops the selection
    s.childEmit(LinesComment, "lines-comment", LinesCommentEvents.Cleared());
    expect(picked()).toBeNull();

    // Clicking or dragging the gutter `+` opens the comment form immediately, and dismissing clears picked lines
    press(FileLinesEvents.CommentedLine({ line: 5 }));
    expect(picked()).toEqual({ from: 5, to: 5 });
    expect(childProps(s, LinesComment)).toMatchObject({ from: 5, to: 5, open: true, dragging: false });
    s.childEmit(LinesComment, "lines-comment", LinesCommentEvents.Closed());
    expect(picked()).toBeNull();

    // Dragging across lines hides the pill while dragging and opens on release when started from `+`
    press(FileLinesEvents.DraggedLines({ from: 2, to: 4 }));
    expect(childProps(s, LinesComment)).toMatchObject({ from: 2, to: 4, open: false, dragging: true });
    press(FileLinesEvents.FinishedDrag({ from: 2, to: 4, comment: true }));
    expect(childProps(s, LinesComment)).toMatchObject({ from: 2, to: 4, open: true, dragging: false });

    const comment = { passage: "src/index.ts:2-4\nline 2", comment: "Why?", send: false };
    s.childEmit(LinesComment, "lines-comment", LinesCommentEvents.Commented(comment)).emitted(
      FilePanelEvents.Commented(comment),
    );
    expect(picked()).toBeNull();

    // Dragging line numbers (not `+`) picks the range without forcing the form open
    press(FileLinesEvents.FinishedDrag({ from: 1, to: 3, comment: false }));
    expect(childProps(s, LinesComment)).toMatchObject({ from: 1, to: 3, open: false, dragging: false });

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
    expect(childProps(s, FileLines).canComment).toBe(false);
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
    s.loaded("files", { files: [file, "src/a.ts"], outside: ["dist/"] }).expectMount(KeepScroll({ top: 0, line: 1 }));
    expect(childProps(s, FileMarkdown)).toEqual({ root: path, file, text: "# Guide\n", files: [file, "src/a.ts"] });
    const reference = { file: "src/a.ts", lines: { from: 2, to: 2 } };
    s.childEmit(FileMarkdown, "markdown", FileMarkdownEvents.OpenedFile(reference)).emitted(
      FilePanelEvents.OpenedFile(reference),
    );
    s.click(button("Show source"));
    expect([hasChild(s, FileMarkdown), hasChild(s, FileLines)]).toEqual([false, true]);
    s.expect(button("Show source")).toHaveAttribute("aria-pressed", "true").click(button("Show source"));
    expect(hasChild(s, FileMarkdown)).toBe(true);
    s.loaded("files", { files: [file], outside: [] }).expectMount(KeepScroll({ top: 0, line: 1 }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("FilePanel syncs scroll position between Markdown preview and source", () => {
  const file = "docs/guide.md";
  const body = lines(80);
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: body }));
    s.loaded("files", { files: [file], outside: [] });

    // Scrolling in preview updates both previewTop and the synced source line.
    s.mounted(KeepScroll, { top: 240, line: 18 });
    s.expectMount(KeepScroll({ top: 240, line: 18 }));

    // Returning from another tab restores the exact pixel offset in preview.
    s.props({ ...open(file), active: false }).props(open(file));
    s.loaded("content", content(file, { content: body }))
      .loaded("status", makeGitStatus(path))
      .loaded("files", { files: [file], outside: [] });
    s.expectMount(KeepScroll({ top: 240, line: 18 }));

    // Toggling to source scrolls to the line seen at the top of the preview.
    s.click(button("Show source"));
    expect(childProps(s, FileLines).scrollTo).toMatchObject({ target: { index: 17, offset: 0 }, align: "start" });

    // Scrolling in source clears previewTop so returning to preview jumps to the new line.
    s.childEmit(FileLines, "lines", FileLinesEvents.Scrolled({ place: { index: 49, offset: 5 } }));
    s.click(button("Show source"));
    s.loaded("files", { files: [file], outside: [] }).expectMount(KeepScroll({ top: null, line: 50 }));
  }).pipe(Effect.scoped, Effect.runSync);

  // Opening a Markdown file at a target line and switching to preview jumps to that line.
  Effect.gen(function* () {
    const s = yield* opened(content(file, { content: body }), {
      ...open(file),
      target: { from: 30, to: 31, count: 1 },
    });
    s.click(button("Show source"));
    s.loaded("files", { files: [file], outside: [] }).expectMount(KeepScroll({ top: null, line: 30 }));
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

test("FileLines marks what has changed, and reports line picks, gutter comments, and drags", () => {
  const value = content("a.ts", { content: lines(3) });
  const patch = ["@@ -1,2 +1,3 @@", " line 1", "-old", "+line 2", "+line 3", ""].join("\n");
  const diff: GitFileDiff = { file: "a.ts", scope: "uncommitted", patch, binary: false, truncated: false };
  const marks = (color: string) => Locator.className(color);
  Effect.gen(function* () {
    const props = {
      content: value,
      diff,
      untracked: false,
      picked: null,
      canComment: true,
      viewportId: "lines",
      scrollTo: null,
    };
    const s = yield* HtmlScene.make(FileLines, props);
    s.expectMount(FollowLineDrag({ lineCount: 3, rowHeight: 20 }));
    s.expect(marks("bg-ye")).toHaveCount(1).expect(marks("bg-gr")).toHaveCount(1);
    s.click(button("Select line 2")).emitted(FileLinesEvents.Picked({ line: 2, extend: false }));
    s.click(button("Comment on line 2")).emitted(FileLinesEvents.CommentedLine({ line: 2 }));
    s.mounted(FollowLineDrag, LineDragEvent.Updated({ from: 1, to: 3 })).emitted(
      FileLinesEvents.DraggedLines({ from: 1, to: 3 }),
    );
    s.mounted(FollowLineDrag, LineDragEvent.Finished({ from: 1, to: 3, comment: true })).emitted(
      FileLinesEvents.FinishedDrag({ from: 1, to: 3, comment: true }),
    );
    s.mounted(FollowLineDrag, LineDragEvent.Cancelled()).emitted(FileLinesEvents.CancelledDrag());
    s.props({ ...props, picked: { from: 2, to: 3 } })
      .expect(button("Select line 3"))
      .toHaveAttribute("aria-pressed", "true")
      .expect(button("Select line 1"))
      .toHaveAttribute("aria-pressed", "false");
    s.props({ ...props, canComment: false })
      .expect(button("Comment on line 2"))
      .toBeAbsent();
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

test("FileMarkdown renders centered HTML blocks, local images, and HTML file links", () => {
  const files = ["README.md", "README.ja.md", "packages/design/app-icons/AppIcon.png"];
  const text = [
    '<p align="center"> <img src="packages/design/app-icons/AppIcon.png" alt="hiramake" width="120" height="120" /> </p>',
    '<h1 align="center">hiramake</h1>',
    '<p align="center"> A macOS menu bar app for running coding agents in Git worktrees. </p>',
    '<p align="center"> English | <a href="README.ja.md">日本語</a> </p>',
  ].join("\n");
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(FileMarkdown, { root: path, file: "README.md", text, files });
    expect(childProps(s, MarkdownImage)).toEqual({
      path,
      file: "packages/design/app-icons/AppIcon.png",
      alt: "hiramake",
      title: null,
      width: "120px",
      height: "120px",
      align: null,
    });
    s.expect(Locator.tag("h1"))
      .toHaveText("hiramake")
      .expect(Locator.tag("h1"))
      .toHaveAttribute("data-source-line", "2")
      .expect(Locator.text("A macOS menu bar app for running coding agents in Git worktrees."))
      .toExist()
      .click(button("日本語"))
      .emitted(FileMarkdownEvents.OpenedFile({ file: "README.ja.md", lines: null }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("MarkdownImage renders PNG and SVG files from the worktree, handles loading/sizing/align, and falls back on error", () => {
  const baseProps = {
    path,
    file: "packages/design/app-icons/AppIcon.png",
    alt: "hiramake",
    title: null,
    width: "120px",
    height: "120px",
    align: null as "left" | "right" | "top" | "middle" | "bottom" | null,
  };
  Effect.gen(function* () {
    const url = "data:image/png;base64,AAAA";
    const s = yield* HtmlScene.make(MarkdownImage, baseProps);
    // Loading state renders a sized placeholder while dimensions are known.
    s.expect(Locator.tag("span")).toHaveAttribute("aria-hidden", "true");

    s.loaded("content", content(baseProps.file, { binary: true, image: url }))
      .expect(Locator.tag("img"))
      .toHaveAttribute("src", url)
      .expect(Locator.tag("img"))
      .toHaveAttribute("alt", "hiramake");

    s.props({ ...baseProps, height: null, align: "left" })
      .loaded("content", content(baseProps.file, { binary: true, image: url }))
      .expect(Locator.tag("img"))
      .toHaveAttribute("src", url);

    s.loaded("content", content("logo.svg", { content: "<svg/>" }))
      .expect(Locator.tag("img"))
      .toHaveAttribute("src", "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");

    s.loadFailed("content", new CommandError({ message: "File not found" }))
      .expect(Locator.tag("img"))
      .toBeAbsent()
      .expect(Locator.text("hiramake"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("resolveLocalImage uses exact paths, supports root-relative / paths, and never falls back to suffix matches", () => {
  const fileSet = new Set(["packages/design/app-icons/AppIcon.png", "docs/banner.svg"]);
  expect(resolveLocalImage("/packages/design/app-icons/AppIcon.png", fileSet, "docs")).toBe(
    "packages/design/app-icons/AppIcon.png",
  );
  expect(resolveLocalImage("banner.svg", fileSet, "docs")).toBe("docs/banner.svg");
  expect(resolveLocalImage("../packages/design/app-icons/AppIcon.png", fileSet, "docs")).toBe(
    "packages/design/app-icons/AppIcon.png",
  );
  // Missing relative path must not fall back to a different file with the same suffix.
  expect(resolveLocalImage("assets/AppIcon.png", fileSet, "")).toBeNull();
  expect(resolveLocalImage("AppIcon.png", fileSet, "")).toBeNull();
  expect(resolveLocalImage("https://example.com/AppIcon.png", fileSet, "")).toBeNull();
});

test("renderMarkdown keeps raw HTML as literal text so proposals and memos cannot hide content", () => {
  const PlainMarkdownHost = Html.component({
    name: "PlainMarkdownHost",
    props: Schema.Struct({ text: Schema.String }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => renderMarkdown(h, h.props.text),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PlainMarkdownHost, {
      text: "<details><summary>Hidden</summary>Secret action</details>",
    });
    s.expect(Locator.tag("details"))
      .toBeAbsent()
      .expect(Locator.text("<details><summary>Hidden</summary>Secret action</details>"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("LinesComment follows its lines, opens the form, and reports actions", () => {
  const props = {
    from: 12,
    to: 14,
    passage: "a.ts:12-14\na\nb\nc",
    composer: "t1",
    viewportId: "lines",
    open: false,
    dragging: false,
  };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(LinesComment, props);
    s.expectMount(FollowLines({ viewportId: "lines", to: 14 }));
    s.click(button("Comment on lines 12–14")).emitted(LinesCommentEvents.Opened());
    s.click(button("Clear selection")).emitted(LinesCommentEvents.Cleared());

    // Hidden while dragging
    s.props({ ...props, dragging: true })
      .expect(button("Comment on lines 12–14"))
      .toBeAbsent();

    // When open, hides the pill and mounts ShowCommentForm; reports submit and close
    s.props({ ...props, open: true })
      .expect(button("Comment on lines 12–14"))
      .toBeAbsent();
    const form = mountArgs(s.view, ShowCommentForm)!;
    expect(form.passage).toBe(props.passage);
    const submitted = CommentFormAction.Submitted({ comment: "Why?", send: true });
    s.mounted(ShowCommentForm, submitted).emitted(
      LinesCommentEvents.Commented({ passage: props.passage, comment: "Why?", send: true }),
    );
    s.mounted(ShowCommentForm, CommentFormAction.Closed()).emitted(LinesCommentEvents.Closed());

    // Updates dock attribute when scrolled out of view, and singular label for a single line
    s.props({ ...props, to: 12 })
      .mounted(FollowLines, "above")
      .expect(button("Comment on line 12"))
      .toHaveAttribute("aria-expanded", "false");
  }).pipe(Effect.scoped, Effect.runSync);
});
