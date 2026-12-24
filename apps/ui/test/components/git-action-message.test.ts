import { expect, test } from "bun:test";
import { GitPromptAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import type { Mount, View } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { GitActionMessage } from "../../src/components/thread/GitActionMessage";
import { ShowGitPrompt } from "../../src/components/thread/lib/GitPromptMounts";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { childProps, hasChild } from "./lib/scene";
import { userMessage } from "./lib/builders";

const prompt = "# コミットしてプッシュ\n\n## 目的\nプッシュする。";
const button = HtmlLocator.role("button", { name: "システム指示を表示" });

const findPrompt = (node: View.Node<any, any>): Parameters<typeof ShowGitPrompt>[0] | undefined => {
  if (node._tag !== "Element") return undefined;
  if (node.mount?.name === "ShowGitPrompt") return node.mount.args as ReturnType<typeof findPrompt>;
  for (const child of node.children) {
    const hit = findPrompt(child);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/** What the app is given to show in the popover. Null while it is closed. */
const shownPrompt = (s: { readonly view: View.Node<any, any>; expectMount(mount: Mount.Any): unknown }) => {
  const hit = findPrompt(s.view);
  if (hit === undefined) return null;
  s.expectMount(ShowGitPrompt(hit));
  return hit.text;
};

test("a git action is shown by its name, and the app shows its prompt from one press to the next", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitActionMessage, { action: "commitAndPush", prompt });
    s.expect(HtmlLocator.role("article")).toHaveText(/コミットしてプッシュ$/);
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

test("TimelineItemView draws a git action's message short, and any other as it was written", () => {
  Effect.gen(function* () {
    const props = { provider: "claude", cwd: "/repo" } as const;
    const item = userMessage(prompt);
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item: { ...item, gitAction: "commitAndPush" } });
    expect(childProps(s, GitActionMessage)).toEqual({ action: "commitAndPush", prompt });
    s.props({ ...props, item });
    expect(hasChild(s, GitActionMessage)).toBe(false);
    s.expect(HtmlLocator.role("article")).toHaveText(/## 目的/);
  }).pipe(Effect.scoped, Effect.runSync);
});
