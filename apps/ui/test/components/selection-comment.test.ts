import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { FollowSelection } from "../../src/components/comment/lib/FollowSelection";
import {
  SelectionComment,
  SelectionCommentEvents,
  SelectionCommentMessage,
} from "../../src/components/comment/SelectionComment";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { userMessage } from "./lib/builders";

const { Commented } = SelectionCommentEvents;
const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const popup = HtmlLocator.role("dialog", { name: "選択範囲へのコメント" });
const comment = HtmlLocator.role("textbox", { name: "コメント" });

const run = <A>(effect: Effect.Effect<A, any, any>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(TestHost.layer())) as Effect.Effect<A>);

test("what is selected can be commented on, and sent or only added", () =>
  run(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SelectionComment, { area: "timeline" });
      yield* play.expect(button("コメント")).toBeAbsent();
      yield* play.mounted(FollowSelection, "It works.");
      yield* play.click(button("コメント"));
      yield* play.expect(popup).toHaveText(/It works\./);
      // The selection is in the text box now.
      yield* play.mounted(FollowSelection, null);
      yield* play.expect(button(/^送信/)).toBeDisabled();
      yield* play.keydown(comment, "Enter", { meta: true, shift: true });
      expect(play.root.emitted).toEqual([]);

      yield* play.type(comment, "Does it?");
      yield* play.keydown(comment, "Enter", { meta: true });
      yield* play.expect(popup).toBeAbsent();
      yield* play.expect(button("コメント")).toBeAbsent();

      yield* play.mounted(FollowSelection, "It is done.");
      yield* play.click(button("コメント"));
      yield* play.expect(comment).toHaveValue("");
      yield* play.type(comment, "Show me");
      yield* play.click(button(/^送信/));
      expect(play.root.emitted).toEqual([
        Commented({ passage: "It works.", comment: "Does it?", send: false }),
        Commented({ passage: "It is done.", comment: "Show me", send: true }),
      ]);
    }),
  ));

test("a comment is not lost to a click elsewhere, but can be cancelled", () =>
  run(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SelectionComment, { area: "timeline" });
      yield* play.mounted(FollowSelection, "It works.");
      yield* play.click(button("コメント"));
      yield* play.type(comment, "Does it?");
      play.root.send(SelectionCommentMessage.LeftComment());
      yield* play.expect(popup).toExist();
      yield* play.click(button("キャンセル"));
      yield* play.expect(popup).toBeAbsent();
      expect(play.root.emitted).toEqual([]);
    }),
  ));

test("a message shows the passages it quotes apart from its comments", () => {
  Effect.gen(function* () {
    const item = userMessage("> It works.\n\nDoes it?");
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo" });
    s.expect(Locator.tag("blockquote")).toHaveText("It works.");
    s.expect(HtmlLocator.role("article")).toHaveText(/It works\.Does it\?$/);
  }).pipe(Effect.scoped, Effect.runSync);
});
