import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Collapsible } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { TimelineItemEvents, TimelineItemView } from "../../src/components/thread/TimelineItem";
import { FOLD } from "../../src/components/thread/lib/styles";
import { TurnChanges, TurnChangesEvents } from "../../src/components/thread/TurnChanges";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { branchFile } from "../../src/fixtures/git";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { assistantMessage, turnFiles, turnSummary } from "../../src/fixtures/workspace";
import { childProps, pressedFold } from "./lib/scene";

const line = Locator.testId("turn-changes");
const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const files = (count: number) =>
  Array.from({ length: count }, (_, i) => branchFile(`src/file-${i + 1}.ts`, "modified", 1, 0));

test("a turn's changes are a line until it is opened, and a press on a file shows its diff or the file", () => {
  Effect.gen(function* () {
    const changes = turnFiles([
      branchFile("src/git/Git.ts", "modified", 12, 3),
      branchFile("src/old.ts", "deleted", 0, 40),
    ]);
    const s = yield* HtmlScene.make(TurnChanges, { changes });
    s.expect(line).toHaveText("2 files changed+12-43");

    s.childEmit(Collapsible, "list", pressedFold(true));
    s.expect(button(/Git\.ts/)).toHaveText("Git.tssrc/git+12-3");
    s.click(button(/Git\.ts/)).emitted(TurnChangesEvents.OpenedChanges({ file: "src/git/Git.ts" }));
    s.click(button("Open file")).emitted(TurnChangesEvents.OpenedFile({ file: "src/git/Git.ts" }));
    // One that is gone has only its diff, so there was no second button to open a file
    s.click(button(/old\.ts/)).emitted(TurnChangesEvents.OpenedChanges({ file: "src/old.ts" }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the only file of a turn is there without a fold", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TurnChanges, { changes: turnFiles(files(1)) });
    s.expect(Locator.text("1 file changed")).toBeAbsent();
    s.click(button(/file-1\.ts/)).emitted(TurnChangesEvents.OpenedChanges({ file: "src/file-1.ts" }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a long list shows its first files, then all that are named, and leaves the rest to the changes' tab", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TurnChanges, { changes: { ...turnFiles(files(10)), files: 30 } });
    s.childEmit(Collapsible, "list", pressedFold(true));
    s.expect(button(/file-6\.ts/)).toExist();
    s.expect(button(/file-7\.ts/)).toBeAbsent();

    s.click(button("24 more files")).resolve(HtmlCommand.Focus, { found: true });
    s.expect(button(/file-10\.ts/)).toExist();
    s.click(button("See 20 more files in Changes")).emitted(TurnChangesEvents.OpenedChanges({ file: null }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the keyboard goes on at the first of the files that a press adds", () =>
  Effect.gen(function* () {
    const p = yield* HtmlPlay.make(TurnChanges, { changes: turnFiles(files(10)) });
    yield* p.click(button(/^10 files changed/));
    yield* p.click(button("4 more files"));
    yield* p.expect(button(/file-7\.ts/)).toBeFocused();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("only a press that adds files holds the timeline where it is", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TurnChanges, { changes: { ...turnFiles(files(10)), files: 30 } });
    s.childEmit(Collapsible, "list", pressedFold(true));
    s.expect(button("24 more files")).toHaveAttribute(FOLD, "");
    s.click(button("24 more files")).resolve(HtmlCommand.Focus, { found: true });
    s.expect(Locator.attr(FOLD)).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the files of a worktree that was removed are only named, as they can't be opened any more", () => {
  Effect.gen(function* () {
    const changes = { ...turnFiles(files(10)), files: 30 };
    const s = yield* HtmlScene.make(TurnChanges, { changes, archived: true });
    s.childEmit(Collapsible, "list", pressedFold(true));
    s.expect(Locator.text("file-1.ts")).toExist();
    s.expect(button(/file-|Open file/)).toBeAbsent();
    // Those that the server named can still be seen
    s.click(button("24 more files")).resolve(HtmlCommand.Focus, { found: false });
    s.expect(Locator.text("file-10.ts")).toExist();
    s.expect(Locator.text("20 more files")).toExist();
    s.expect(button(/more files/)).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a line for a single file more is not worth it", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TurnChanges, { changes: turnFiles(files(7)) });
    s.childEmit(Collapsible, "list", pressedFold(true));
    s.expect(button(/file-7\.ts/)).toExist();
    s.expect(button(/more file/)).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the files come below the last reply once the server has told of them, and the footer leaves them out", () =>
  Effect.gen(function* () {
    const Item = TimelineItemView.pipe(
      Component.provide(
        Layer.merge(
          threadCommandsLayer,
          liveThreadsLayer(() => []),
        ),
      ),
    );
    const props = { provider: "claude", cwd: "/repo", mentionable: [], item: assistantMessage("Done") } as const;
    const p = yield* HtmlPlay.make(Item, { ...props, summary: turnSummary() });
    yield* p.expect(line).toHaveText("");
    p.root.setProps({ ...props, summary: turnSummary({ changes: turnFiles(files(3)) }) });
    yield* p.expect(line).toHaveText("3 files changed+3");
    yield* p.expect(Locator.testId("message-footer")).toHaveText(/18\.4s\$0\.0421$/);

    // A turn from before the log named the files only says how many, in the footer
    const counted = { files: 3, additions: 42, deletions: 7, list: null };
    p.root.setProps({ ...props, summary: turnSummary({ changes: counted }) });
    yield* p.expect(line).toHaveText("");
    yield* p.expect(Locator.testId("message-footer")).toHaveText(/3 files\+42-7$/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("a turn that ended without a reply has its files too, and an item tells which turn they are of", () => {
  Effect.gen(function* () {
    const summary = turnSummary({ turnId: "turn-7", status: "interrupted", changes: turnFiles(files(2)) });
    const s = yield* HtmlScene.make(TimelineItemView, {
      provider: "claude",
      cwd: "/repo",
      mentionable: [],
      item: summary,
    });
    expect(childProps(s, TurnChanges, "changes")).toEqual({ changes: summary.changes, archived: false });
    s.childEmit(TurnChanges, "changes", TurnChangesEvents.OpenedChanges({ file: "src/file-1.ts" })).emitted(
      TimelineItemEvents.OpenedChanges({ turnId: "turn-7", file: "src/file-1.ts" }),
    );
    s.childEmit(TurnChanges, "changes", TurnChangesEvents.OpenedFile({ file: "src/file-1.ts" })).emitted(
      TimelineItemEvents.OpenedFile({ reference: { text: "src/file-1.ts", file: "src/file-1.ts", lines: null } }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});
