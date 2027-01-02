import { expect, test } from "bun:test";
import { MenuAction } from "@hiramake/protocol/window";
import { Effect, Layer } from "effect";
import { Component, type Mount, type View } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { menuItem, ShowMenu } from "../../src/components/kit/lib/ShowMenu";
import { CopyMessageButton, CopyMessageButtonMessage } from "../../src/components/thread/CopyMessageButton";
import { ForwardMenu, ForwardMenuEvents } from "../../src/components/thread/ForwardMenu";
import { MessageFooter, MessageFooterEvents } from "../../src/components/thread/MessageFooter";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { assistantMessage, at, forwardTargets, turnSummary, userMessage } from "../../src/fixtures/workspace";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { childProps, hasChild, mountArgs } from "./lib/scene";

const copy = HtmlLocator.role("button", { name: "Copy message" });
const copied = Locator.text("Copied");
const props = { provider: "claude", cwd: "/repo", mentionable: [] } as const;

test("CopyMessageButton copies the message as it was written, and says so in its place for a moment", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CopyMessageButton, { text: "**Done**" });
    s.expect(copied)
      .toBeAbsent()
      .click(copy)
      .expectExact(CopyText.make({ text: "**Done**" }));
    s.resolve(CopyText, { text: "**Done**" }).expect(copied).toExist();
    // No toast says so too.
    expect(s.pending).toEqual([]);
    s.subscription("copied:1", CopyMessageButtonMessage.FinishedCopied()).expect(copied).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("CopyMessageButton tells in a toast when it could not copy", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CopyMessageButton, { text: "**Done**" });
    // Also right after it could, which it then no longer says.
    s.click(copy).resolve(CopyText, { text: "**Done**" }).expect(copied).toExist();
    s.click(copy)
      .fail(CopyText, new CommandError({ message: "Could not copy text" }))
      .expectExact(ShowToast.make({ id: "copied-message", title: "Could not copy text" }))
      .resolve(ShowToast, Component.noop)
      .expect(copied)
      .toBeAbsent();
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

const forward = HtmlLocator.role("button", { name: "Forward to another thread" });

/** What the app is given to show in the menu, a list for each group. Null while it is closed. */
const shownMenu = (s: { readonly view: View.Node<any, any>; expectMount(mount: Mount.Any): unknown }) => {
  const hit = mountArgs(s.view, ShowMenu);
  if (hit === undefined) return null;
  s.expectMount(ShowMenu(hit));
  return hit.menu.groups;
};

const newThread = menuItem({ value: "new-thread", label: "New Thread", icon: "plus" });
const notice = (label: string) => [menuItem({ value: "notice", label, enabled: false })];

test("ForwardMenu has the app list a new thread and the others from one press to the next", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ForwardMenu, { from: "t1" });
    expect(shownMenu(s)).toBeNull();
    s.click(forward);
    expect(shownMenu(s)).toEqual([[newThread], notice("Loading threads…")]);
    s.loaded("targets", forwardTargets);
    expect(shownMenu(s)).toEqual([
      [newThread],
      forwardTargets.map((thread) => menuItem({ value: thread.threadId, label: thread.title, thread })),
    ]);
    s.click(forward);
    expect(shownMenu(s)).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ForwardMenu tells which thread was picked, and closes", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ForwardMenu, { from: "t1" });
    const pick = (value: string) => s.click(forward).mounted(ShowMenu, MenuAction.Picked({ value }));
    pick("t2").emitted(ForwardMenuEvents.Picked({ to: "t2" }));
    expect(shownMenu(s)).toBeNull();
    pick("new-thread").emitted(ForwardMenuEvents.Picked({ to: null }));
    s.click(forward).mounted(ShowMenu, MenuAction.Closed());
    expect(shownMenu(s)).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a new thread is still there to forward to without any others", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ForwardMenu, { from: "t1" });
    s.click(forward).loaded("targets", []);
    expect(shownMenu(s)).toEqual([[newThread], notice("No other threads.")]);
    s.loadFailed("targets", new CommandError({ message: "down" }));
    expect(shownMenu(s)).toEqual([[newThread], notice("Could not load threads.")]);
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

test("a message of the user has the time and a button that copies it, but no button without any text", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item: userMessage("**Fix** the bug") });
    expect(childProps(s, CopyMessageButton, "copy")).toEqual({ text: "**Fix** the bug" });
    s.expect(Locator.testId("user-message-footer")).toHaveText(/^\d{1,2}:\d{2}\s?[AP]M$/);
    s.props({ ...props, item: userMessage("") });
    expect(hasChild(s, CopyMessageButton)).toBe(false);
  }).pipe(Effect.scoped, Effect.runPromise));

test("the footer shows the time, and the turn's duration and cost but not that it completed", () =>
  Effect.gen(function* () {
    const Item = TimelineItemView.pipe(
      Component.provide(
        Layer.merge(
          threadCommandsLayer,
          liveThreadsLayer(() => []),
        ),
      ),
    );
    const p = yield* HtmlPlay.make(Item, { ...props, item: assistantMessage("Done"), summary: turnSummary() });
    yield* p.expect(Locator.testId("message-footer")).toHaveText(/^\d{1,2}:\d{2}\s?[AP]M18\.4s\$0\.0421$/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("a turn that did not complete still says so", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item: turnSummary({ status: "interrupted" }) });
    s.expect(Locator.text("Interrupted"))
      .toExist()
      .props({ ...props, item: turnSummary() });
    s.expect(Locator.text("Completed", { exact: false }))
      .toBeAbsent()
      .expect(Locator.text("18.4s"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
