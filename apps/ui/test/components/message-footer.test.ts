import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { MessageFooter } from "../../src/components/thread/MessageFooter";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { assistantMessage, at, turnSummary } from "../../src/fixtures/workspace";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { childProps, hasChild } from "./lib/scene";

const copy = HtmlLocator.role("button", { name: "メッセージをコピー" });
const props = { provider: "claude", cwd: "/repo", mentionable: [] } as const;

test("MessageFooter copies the message as it was written, and tells whether it did", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(MessageFooter, { text: "**Done**", at: at(5) });
    s.click(copy).expectExact(CopyText);
    expect(s.pending[0]?.command.args).toEqual({ text: "**Done**" });
    s.resolve(CopyText, { text: "**Done**" }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-message", title: "メッセージをコピーしました" });
    s.resolve(ShowToast, Component.noop);

    s.click(copy)
      .fail(CopyText, new CommandError({ message: "テキストをコピーできませんでした" }))
      .expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({ id: "copied-message", title: "テキストをコピーできませんでした" });
    s.resolve(ShowToast, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a reply has its footer once it is written, with the figures of the turn it ended", () => {
  Effect.gen(function* () {
    const item = assistantMessage("Done", { streaming: true });
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item });
    expect(hasChild(s, MessageFooter, "footer")).toBe(false);
    const [written, summary] = [{ ...item, streaming: false }, turnSummary()];
    s.props({ ...props, item: written, summary });
    expect(childProps(s, MessageFooter, "footer")).toEqual({ text: "Done", at: item.at, summary });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the footer shows the time, and the turn's duration and cost but not that it completed", () =>
  Effect.gen(function* () {
    const Item = TimelineItemView.pipe(Component.provide(Layer.merge(threadCommandsLayer, liveThreadsLayer(() => []))));
    const p = yield* HtmlPlay.make(Item, { ...props, item: assistantMessage("Done"), summary: turnSummary() });
    yield* p.expect(Locator.testId("message-footer")).toHaveText(/^\d{1,2}:\d{2}18\.4s\$0\.0421$/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("a turn that did not complete still says so", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item: turnSummary({ status: "interrupted" }) });
    s.expect(Locator.text("中断")).toExist().props({ ...props, item: turnSummary() });
    s.expect(Locator.text("完了")).toBeAbsent().expect(Locator.text("18.4s")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
