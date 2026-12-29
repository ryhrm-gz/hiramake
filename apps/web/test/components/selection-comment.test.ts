import { expect, test } from "bun:test";
import { CommentFormAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import type { Mount, View } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { FollowSelection } from "../../src/components/comment/lib/FollowSelection";
import { FollowTerminalSelection } from "../../src/components/comment/lib/FollowTerminalSelection";
import { ShowCommentForm } from "../../src/components/comment/lib/ShowCommentForm";
import { SelectionComment, SelectionCommentEvents } from "../../src/components/comment/SelectionComment";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { userMessage } from "../../src/fixtures/workspace";
import { mountArgs } from "./lib/scene";

const { Commented } = SelectionCommentEvents;
const source = { _tag: "Area", id: "timeline" } as const;
const button = HtmlLocator.role("button", { name: "Comment" });

/** The passage that the app shows a form for. Null while there is none. */
const commentedPassage = (s: { readonly view: View.Node<any, any>; expectMount(mount: Mount.Any): unknown }) => {
  const hit = mountArgs(s.view, ShowCommentForm);
  s.expectMount(FollowSelection({ area: "timeline", open: hit !== undefined }));
  if (hit === undefined) return null;
  s.expectMount(ShowCommentForm(hit));
  return hit.passage;
};

test("what is selected can be commented on, and sent or only added", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SelectionComment, { source, composer: "t1" });
    s.expect(button).toBeAbsent();
    s.mounted(FollowSelection, "It works.");
    s.click(button);
    expect(commentedPassage(s)).toBe("It works.");
    s.expect(button).toBeAbsent();
    // The selection is given up for the form.
    s.mounted(FollowSelection, null);
    expect(commentedPassage(s)).toBe("It works.");
    s.mounted(ShowCommentForm, CommentFormAction.Submitted({ comment: "Does it?", send: false })).emitted(
      Commented({ passage: "It works.", comment: "Does it?", send: false }),
    );
    expect(commentedPassage(s)).toBeNull();
    s.expect(button).toBeAbsent();

    s.mounted(FollowSelection, "It is done.");
    s.click(button);
    s.mounted(ShowCommentForm, CommentFormAction.Submitted({ comment: "Show me", send: true })).emitted(
      Commented({ passage: "It is done.", comment: "Show me", send: true }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("what is selected in a terminal goes by its title in the form, and says which it is in the comment", () => {
  Effect.gen(function* () {
    const terminal = { _tag: "Terminal", terminalId: "run-7f", name: "run-dev", title: "Run: dev" } as const;
    const s = yield* HtmlScene.make(SelectionComment, { source: terminal, composer: "t1" });
    s.mounted(FollowTerminalSelection, "  1 fail\n  2 pass\n");
    s.click(button);
    s.expectMount(FollowTerminalSelection({ terminalId: "run-7f", open: true }));
    const form = mountArgs(s.view, ShowCommentForm)!;
    expect(form.passage).toBe("Run: dev\n  1 fail\n  2 pass\n");
    s.expectMount(ShowCommentForm(form));
    s.mounted(ShowCommentForm, CommentFormAction.Submitted({ comment: "why?", send: false })).emitted(
      Commented({ passage: "@terminal:run-dev\n  1 fail\n  2 pass", comment: "why?", send: false }),
    );
    s.expectMount(FollowTerminalSelection({ terminalId: "run-7f", open: false }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a comment can be cancelled in the app", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SelectionComment, { source, composer: "t1" });
    s.mounted(FollowSelection, "It works.");
    s.click(button);
    s.mounted(ShowCommentForm, CommentFormAction.Closed());
    expect(commentedPassage(s)).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message shows the passages it quotes apart from its comments", () => {
  Effect.gen(function* () {
    const item = userMessage("> It works.\n\nDoes it?");
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo", mentionable: [] });
    s.expect(Locator.tag("blockquote")).toHaveText("It works.");
    s.expect(HtmlLocator.role("article")).toHaveText(/It works\.Does it\?\d{1,2}:\d{2}\s?[AP]M$/);
  }).pipe(Effect.scoped, Effect.runSync);
});
