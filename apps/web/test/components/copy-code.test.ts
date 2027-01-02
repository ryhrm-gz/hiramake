import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { formatForwardedReply, formatQuote } from "@hiramake/protocol";
import { CodeCopyTip, CodeCopyTipMessage } from "../../src/components/thread/CodeCopyTip";
import { CopyCodeButton, CopyCodeButtonMessage } from "../../src/components/thread/CopyCodeButton";
import { COPYABLE, FollowCode, lineAt, tipPlace } from "../../src/components/thread/lib/FollowCode";
import { KeepAtEnd } from "../../src/components/thread/lib/KeepAtEnd";
import { TimelineList } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { assistantMessage, userMessage } from "../../src/fixtures/workspace";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { childProps, hasChild } from "./lib/scene";

const copy = HtmlLocator.role("button", { name: "Copy code" });
const copied = Locator.text("Copied");
const failure = new CommandError({ message: "Could not copy text" });

const reply = (text: string, options: { readonly streaming?: boolean } = {}) => ({
  item: assistantMessage(text, { id: "reply", ...options }),
  provider: "claude" as const,
  mentionable: [],
  cwd: "/repo",
});
const copyable = Locator.attr(COPYABLE, "");

test("CopyCodeButton copies the code and says so in its place for a moment", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CopyCodeButton, { code: "bun install\nbun run dev" });
    s.expect(copied)
      .toBeAbsent()
      .click(copy)
      .expectExact(CopyText.make({ text: "bun install\nbun run dev" }));
    s.resolve(CopyText, { text: "bun install\nbun run dev" })
      .expect(copied)
      .toExist()
      .subscription("copied:1", CopyCodeButtonMessage.FinishedCopied())
      .expect(copied)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("CopyCodeButton tells in a toast when it could not copy", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CopyCodeButton, { code: "bun install" });
    s.click(copy)
      .fail(CopyText, failure)
      .expectExact(ShowToast.make({ id: "copied-code", title: failure.message }))
      .resolve(ShowToast, Component.noop)
      .expect(copied)
      .toBeAbsent();

    // Also right after it could, which it then no longer says.
    s.click(copy).resolve(CopyText, { text: "bun install" }).expect(copied).toExist();
    s.click(copy).fail(CopyText, failure).resolve(ShowToast, Component.noop).expect(copied).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("CopyCodeButton says so for as long again when it copies once more", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CopyCodeButton, { code: "bun install" });
    s.click(copy).resolve(CopyText, { text: "bun install" });
    expect(s.subscriptions).toEqual(["copied:1"]);
    // Another one, so its time begins anew.
    s.click(copy).resolve(CopyText, { text: "bun install" });
    expect(s.subscriptions).toEqual(["copied:2"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("CodeCopyTip offers to copy the code that the pointer is on, and copies it on a press", () => {
  const offer = Locator.text("Copy");
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CodeCopyTip, {});
    s.expectMount(FollowCode({ shown: false }))
      .expect(offer)
      .toBeAbsent();
    s.mounted(FollowCode, { _tag: "Pointed" }).expect(offer).toExist();
    s.mounted(FollowCode, { _tag: "Left" }).expect(offer).toBeAbsent();

    s.mounted(FollowCode, { _tag: "Pointed" });
    s.mounted(FollowCode, { _tag: "Pressed", code: "bun run test" }).expectExact(
      CopyText.make({ text: "bun run test" }),
    );
    s.resolve(CopyText, { text: "bun run test" }).expect(copied).toExist();
    // It is still said once the pointer has gone on.
    s.mounted(FollowCode, { _tag: "Left" }).expect(copied).toExist();
    s.subscription("copied:3", CodeCopyTipMessage.FinishedCopied()).expect(copied).toBeAbsent();

    s.mounted(FollowCode, { _tag: "Pressed", code: "bun run test" })
      .fail(CopyText, failure)
      .expectExact(ShowToast.make({ id: "copied-code", title: failure.message }))
      .resolve(ShowToast, Component.noop)
      .expect(copied)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("CodeCopyTip says only where the code was pressed that it was copied", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CodeCopyTip, {});
    const press = (code: string) => s.mounted(FollowCode, { _tag: "Pressed", code });

    // The pointer is gone before it was copied, but the tip is still over that code.
    s.mounted(FollowCode, { _tag: "Pointed" });
    press("bun install");
    s.mounted(FollowCode, { _tag: "Left" }).resolve(CopyText, { text: "bun install" }).expect(copied).toExist();
    expect(s.subscriptions).toEqual(["copied:2"]);

    // The next one is said for as long: another subscription, so its time begins anew.
    press("bun run dev").resolve(CopyText, { text: "bun run dev" }).expect(copied).toExist();
    expect(s.subscriptions).toEqual(["copied:3"]);
    s.subscription("copied:3", CodeCopyTipMessage.FinishedCopied());

    // The pointer is on other code by then.
    press("bun run test");
    s.mounted(FollowCode, { _tag: "Pointed" }).resolve(CopyText, { text: "bun run test" });
    s.expect(copied).toBeAbsent().expect(Locator.text("Copy")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("lineAt finds the line of wrapped code that the pointer is on, or is nearest to", () => {
  const lines = [
    { top: 644.4, bottom: 662.9 },
    { top: 666.1, bottom: 684.6 },
    { top: 687.8, bottom: 706.3 },
  ];
  expect([650, 670, 700].map((y) => lineAt(lines, y))).toEqual([0, 1, 2]);
  // The first whole pixel of a line may be just above it.
  expect([644, 666, 687].map((y) => lineAt(lines, y))).toEqual([0, 1, 2]);
  expect(lineAt([], 10)).toBe(0);
});

test("tipPlace puts the tip over the middle of the code, or below it at the top of the timeline", () => {
  const area = { left: 100, top: 50, right: 700, bottom: 650 };
  const line = (top: number) => ({ left: 200, top, right: 300, bottom: top + 18 });
  expect(tipPlace(line(300), area)).toEqual({ middle: 250, before: 150, after: 450, below: false });
  expect(tipPlace(line(60), area)?.below).toBe(true);
  // Scrolled out at either end.
  expect([tipPlace(line(30), area), tipPlace(line(660), area)]).toEqual([null, null]);
});

test("a reply has a button for each block of code, which copies just that", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      TimelineItemView,
      reply("```bash\nbun install\n```\n\nThen:\n\n- as root\n\n  ```\n  make\n    all\n  ```"),
    );
    expect(childProps(s, CopyCodeButton, "copy-code-0")).toEqual({ code: "bun install" });
    expect(childProps(s, CopyCodeButton, "copy-code-1")).toEqual({ code: "make\n  all" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a block of code that is still being written can't be copied yet", () => {
  Effect.gen(function* () {
    const has = (index: number) => hasChild(s, CopyCodeButton, `copy-code-${index}`);
    const first = "```bash\nbun install\n```\n\nThen";
    const s = yield* HtmlScene.make(TimelineItemView, reply("```bash\nbun ins", { streaming: true }));
    expect(has(0)).toBe(false);
    s.props(reply(first, { streaming: true }));
    expect(has(0)).toBe(true);
    s.props(reply(`${first}\n\n1. run\n\n   \`\`\`\n   bun run`, { streaming: true }));
    expect([has(0), has(1)]).toEqual([true, false]);
    s.props(reply(`${first}\n\n1. run\n\n   \`\`\`\n   bun run dev\n   \`\`\``));
    expect([has(0), has(1)]).toEqual([true, true]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("code in a line of a reply can be copied, but what names a file opens that", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...reply("Run `bun run test`, see `src/a.ts:3`."),
      files: [{ text: "src/a.ts:3", file: "src/a.ts", lines: { from: 3, to: 3 } }],
    });
    expect(s.all(copyable).map((code) => Locator.textOf(code))).toEqual(["bun run test"]);
    s.expect(HtmlLocator.role("button", { name: "src/a.ts:3" })).toExist();

    // What the user wrote is not for them to copy back.
    s.props({ ...reply(""), item: userMessage("run `bun run test`") });
    expect(s.all(copyable)).toEqual([]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the replies that a message quotes are as they were, however many have code", () => {
  const quoted = (threadId: string) =>
    formatQuote(formatForwardedReply(threadId, "Run `bun run test`:\n\n```bash\nbun install\n```"));
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...reply(""),
      item: userMessage(`${quoted("t-1")}\n\n${quoted("t-2")}\n\nWhich one?`),
    });
    expect(s.all(Locator.attr("data-testid", "forwarded-reply"))).toHaveLength(2);
    expect(hasChild(s, CopyCodeButton, "copy-code-0")).toBe(false);
    expect(s.all(copyable)).toEqual([]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("only the timeline on screen has the tip", () => {
  const list = { items: [userMessage("Hi")], steps: {}, provider: "claude", cwd: "/repo", activeTurnId: null } as const;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, mentionable: [], shown: true });
    s.expectMount(KeepAtEnd({ returns: 0 }));
    expect(hasChild(s, CodeCopyTip, "code-copy")).toBe(true);
    s.props({ ...list, mentionable: [], shown: false });
    expect(hasChild(s, CodeCopyTip, "code-copy")).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});
