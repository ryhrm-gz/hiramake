import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { GitActionMessage } from "../../src/components/thread/GitActionMessage";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { childProps, hasChild } from "./lib/scene";
import { userMessage } from "./lib/builders";

const prompt = "# コミットしてプッシュ\n\n## 目的\nプッシュする。";

test("a git action is shown by its name, and its prompt only once asked for", () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(GitActionMessage, { action: "commitAndPush", prompt });
    const popup = HtmlLocator.role("dialog", { name: "システム指示" });
    yield* play.expect(HtmlLocator.role("article")).toHaveText(/コミットしてプッシュ$/);
    yield* play.expect(Locator.text("## 目的")).toBeAbsent();
    yield* play.click(HtmlLocator.role("button", { name: "システム指示を表示" }));
    yield* play.expect(popup).toHaveText(/## 目的/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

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
