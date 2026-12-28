import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Menu, MenuEvents } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { ForwardMenu, ForwardMenuEvents } from "../../src/components/thread/ForwardMenu";
import { MessageFooter, MessageFooterEvents } from "../../src/components/thread/MessageFooter";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { threadCommandsFailingLayer, threadCommandsLayer } from "../../src/fixtures/commands";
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

test("MessageFooter forwards the message from its thread, to another or a new one", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(MessageFooter, { text: "**Done**", at: at(5) });
    expect(hasChild(s, ForwardMenu)).toBe(false);
    s.props({ text: "**Done**", at: at(5), threadId: "t1" });
    expect(childProps(s, ForwardMenu)).toEqual({ from: "t1" });
    s.childEmit(ForwardMenu, "forward", ForwardMenuEvents.Picked({ to: "t2" })).emitted(
      MessageFooterEvents.Forwarded({ from: "t1", to: "t2", text: "**Done**" }),
    );
    s.childEmit(ForwardMenu, "forward", ForwardMenuEvents.Picked({ to: null })).emitted(
      MessageFooterEvents.Forwarded({ from: "t1", to: null, text: "**Done**" }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

const forward = HtmlLocator.role("button", { name: "別のスレッドに転送" });
const target = (name: string | RegExp) => HtmlLocator.role("menuitem", { name });

test("ForwardMenu lists the threads by what tells them apart, and a new one", () =>
  Effect.gen(function* () {
    const p = yield* HtmlPlay.make(ForwardMenu.pipe(Component.provide(threadCommandsLayer)), { from: "t1" });
    yield* p.click(forward);
    yield* p.expect(target(/サイドバーの長い/)).toHaveText(/hiramake · feat\/sidebar-ellipsis実行中$/);
    yield* p.expect(target(/WebGL/)).toHaveText(/12 分前$/);
    yield* p.expect(target(/README/)).toHaveText(/sidebar2 日前$/);
    yield* p.click(target(/WebGL/));
    yield* p.expect(target(/WebGL/)).toBeAbsent();
    yield* p.click(forward);
    yield* p.click(target("新しいスレッド"));
    yield* p.expect(target("新しいスレッド")).toBeAbsent();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("ForwardMenu tells which thread was picked", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ForwardMenu, { from: "t1" });
    const pick = (value: string) => s.childEmit(Menu, MenuEvents.Picked({ value }));
    pick("t2").emitted(ForwardMenuEvents.Picked({ to: "t2" }));
    pick("new-thread").emitted(ForwardMenuEvents.Picked({ to: null }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a new thread is still there to forward to when the threads can't be read", () =>
  Effect.gen(function* () {
    const p = yield* HtmlPlay.make(ForwardMenu.pipe(Component.provide(threadCommandsFailingLayer("down"))), { from: "t1" });
    yield* p.click(forward);
    yield* p.expect(Locator.text("スレッドを読み込めませんでした。")).toExist();
    yield* p.expect(target("新しいスレッド")).toExist();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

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

test("the footer says how much changed in the folder during the turn", () =>
  Effect.gen(function* () {
    const Item = TimelineItemView.pipe(Component.provide(Layer.merge(threadCommandsLayer, liveThreadsLayer(() => []))));
    const summary = turnSummary({ changes: { files: 3, additions: 42, deletions: 7 } });
    const p = yield* HtmlPlay.make(Item, { ...props, item: assistantMessage("Done"), summary });
    yield* p.expect(Locator.testId("message-footer")).toHaveText(/18\.4s\$0\.04213 ファイル\+42-7$/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("a turn that did not complete still says so", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item: turnSummary({ status: "interrupted" }) });
    s.expect(Locator.text("中断")).toExist().props({ ...props, item: turnSummary() });
    s.expect(Locator.text("完了", { exact: false })).toBeAbsent().expect(Locator.text("18.4s")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
