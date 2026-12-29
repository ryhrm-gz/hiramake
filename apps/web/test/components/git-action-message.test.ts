import { expect, test } from "bun:test";
import { GitPromptAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import type { Mount, View } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { GitActionMessage } from "../../src/components/thread/GitActionMessage";
import { ShowGitPrompt } from "../../src/components/thread/lib/GitPromptMounts";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { childProps, hasChild, mountArgs } from "./lib/scene";
import { userMessage } from "../../src/fixtures/workspace";

const prompt = "# コミットしてプッシュ\n\n## 目的\nプッシュする。";
const button = HtmlLocator.role("button", { name: "Show system prompt" });

/** What the app is given to show in the popover. Null while it is closed. */
const shownPrompt = (s: { readonly view: View.Node<any, any>; expectMount(mount: Mount.Any): unknown }) => {
  const hit = mountArgs(s.view, ShowGitPrompt);
  if (hit === undefined) return null;
  s.expectMount(ShowGitPrompt(hit));
  return hit.text;
};

test("a git action is shown by its name, and the app shows its prompt from one press to the next", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitActionMessage, { action: "commitAndPush", prompt });
    s.expect(HtmlLocator.role("article")).toHaveText(/Commit & Push$/);
    expect(shownPrompt(s)).toBeNull();
    s.click(button);
    expect(shownPrompt(s)).toBe(prompt);
    s.click(button);
    expect(shownPrompt(s)).toBeNull();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a git action's prompt that was closed in the app opens again with one press", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitActionMessage, { action: "commitAndPush", prompt });
    s.click(button);
    s.mounted(ShowGitPrompt, GitPromptAction.Closed());
    expect(shownPrompt(s)).toBeNull();
    s.click(button);
    expect(shownPrompt(s)).toBe(prompt);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a git action says which app it was sent from", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitActionMessage, { action: "commit", prompt });
    s.expect(Locator.testId("msg-role")).toHaveText("You");
    s.props({ action: "commit", prompt, fromApp: "Codex" })
      .expect(Locator.testId("msg-role"))
      .toHaveText(/Codex/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView draws a git action's message short, and any other as it was written", () => {
  Effect.gen(function* () {
    const props = { provider: "claude", cwd: "/repo", mentionable: [] } as const;
    const item = userMessage(prompt);
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item: { ...item, gitAction: "commitAndPush" } });
    expect(childProps(s, GitActionMessage)).toEqual({ action: "commitAndPush", prompt });
    s.props({ ...props, item });
    expect(hasChild(s, GitActionMessage)).toBe(false);
    s.expect(HtmlLocator.role("article")).toHaveText(/## 目的/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message says whether the user or another agent wrote it", () => {
  Effect.gen(function* () {
    const props = { provider: "claude", cwd: "/repo", mentionable: [] } as const;
    const item = userMessage("Review it");
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item });
    s.expect(Locator.testId("msg-role")).toHaveText("You");
    s.props({ ...props, item: { ...item, fromThread: "t0" } })
      .expect(Locator.testId("msg-role"))
      .toHaveText("Agent from another thread");
  }).pipe(Effect.scoped, Effect.runSync);
});
