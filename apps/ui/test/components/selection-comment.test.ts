import { expect, test } from "bun:test";
import { CommentFormAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import type { Mount, View } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { FollowSelection } from "../../src/components/comment/lib/FollowSelection";
import { ShowCommentForm } from "../../src/components/comment/lib/ShowCommentForm";
import { SelectionComment, SelectionCommentEvents } from "../../src/components/comment/SelectionComment";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { userMessage } from "./lib/builders";

const { Commented } = SelectionCommentEvents;
const button = HtmlLocator.role("button", { name: "コメント" });

const findForm = (node: View.Node<any, any>): Parameters<typeof ShowCommentForm>[0] | undefined => {
  if (node._tag !== "Element") return undefined;
  if (node.mount?.name === "ShowCommentForm") return node.mount.args as ReturnType<typeof findForm>;
  for (const child of node.children) {
    const hit = findForm(child);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/** The passage that the app shows a form for. Null while there is none. */
const commentedPassage = (s: { readonly view: View.Node<any, any>; expectMount(mount: Mount.Any): unknown }) => {
  const hit = findForm(s.view);
  s.expectMount(FollowSelection({ area: "timeline", open: hit !== undefined }));
  if (hit === undefined) return null;
  s.expectMount(ShowCommentForm(hit));
  return hit.passage;
};

test("what is selected can be commented on, and sent or only added", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SelectionComment, { area: "timeline" });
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

test("a comment can be cancelled in the app", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SelectionComment, { area: "timeline" });
    s.mounted(FollowSelection, "It works.");
    s.click(button);
    s.mounted(ShowCommentForm, CommentFormAction.Closed());
    expect(commentedPassage(s)).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message shows the passages it quotes apart from its comments", () => {
  Effect.gen(function* () {
    const item = userMessage("> It works.\n\nDoes it?");
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo" });
    s.expect(Locator.tag("blockquote")).toHaveText("It works.");
    s.expect(HtmlLocator.role("article")).toHaveText(/It works\.Does it\?$/);
  }).pipe(Effect.scoped, Effect.runSync);
});
