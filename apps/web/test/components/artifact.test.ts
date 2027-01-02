import { expect, test } from "bun:test";
import { Effect, Layer, type Scope } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { artifactDirective, SHOW_ARTIFACT_CALL } from "@hiramake/protocol/artifact";
import { ArtifactFrame, ArtifactFrameMessage } from "../../src/components/thread/ArtifactFrame";
import { FollowArtifactHeight } from "../../src/components/thread/lib/FollowArtifactHeight";
import { ObserveNearViewport } from "../../src/components/thread/lib/ObserveNearViewport";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { threadCommandsLayer } from "../../src/fixtures/commands";
import { artifactsLayer } from "../../src/fixtures/artifacts";
import { liveThreadsLayer } from "../../src/fixtures/live";
import { assistantMessage, toolCall, userMessage } from "../../src/fixtures/workspace";
import type { TimelineItem } from "../../src/state/Timeline";

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>) =>
  effect.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);

const frame = Locator.tag("iframe");
const Item = TimelineItemView.pipe(
  Component.provide(
    Layer.merge(
      threadCommandsLayer,
      liveThreadsLayer(() => []),
    ),
  ),
);
const play = (item: TimelineItem) => HtmlPlay.make(Item, { item, provider: "claude", cwd: "/repo", mentionable: [] });

test("a reply shows an artifact where its line is, in a frame that is of no site", () =>
  run(
    Effect.gen(function* () {
      const reply = yield* play(assistantMessage(`Before\n\n${artifactDirective("a-1")}\n\nAfter`));
      yield* reply.expect(frame).toHaveAttribute("sandbox", "allow-scripts");
      yield* reply.expect(frame).toHaveAttribute("src", /^data:text\/html/);
      yield* reply.expect(HtmlLocator.role("article")).toHaveText(/Before\s*After/);
    }),
  ));

test("the line stays text in a code block, without an id, and in what the user writes", () =>
  run(
    Effect.gen(function* () {
      const line = artifactDirective("a-1");
      for (const item of [
        assistantMessage(`\`\`\`\n${line}\n\`\`\``),
        assistantMessage("::artifact"),
        userMessage(line),
      ]) {
        const shown = yield* play(item);
        yield* shown.expect(frame).toBeAbsent();
        yield* shown.expect(HtmlLocator.role("article")).toHaveText(/::artifact/);
      }
    }),
  ));

test("the frame gets as high as its page says, within limits", () =>
  run(
    Effect.gen(function* () {
      const Frame = ArtifactFrame.pipe(Component.provide(artifactsLayer));
      const shown = yield* HtmlPlay.make(Frame, { id: "a-1" });
      yield* shown.expect(frame).toExist();
      for (const [says, gets] of [
        [320, "320px"],
        [1_000_000, "4000px"],
        [0, "24px"],
      ] as const) {
        yield* shown.mounted(FollowArtifactHeight, says);
        yield* shown.expect(Locator.attr("style")).toHaveAttribute("style", new RegExp(`height: ?${gets}`));
      }
    }),
  ));

test("an artifact unmounts its iframe after staying off-screen while preserving its height", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ArtifactFrame, { id: "a-offscreen" });
    s.loaded("url", "https://example.invalid/artifact")
      .expect(frame)
      .toExist()
      .mounted(FollowArtifactHeight, 320)
      .mounted(ObserveNearViewport, false);
    // Still mounted during the grace period so quick scrolls preserve interactive state.
    s.expect(frame).toExist();
    s.subscription("unmount-offscreen", ArtifactFrameMessage.UnmountedOffscreen())
      .expect(frame)
      .toBeAbsent()
      .expect(Locator.attr("style"))
      .toHaveAttribute("style", /height: ?320px/);
    s.mounted(ObserveNearViewport, true)
      .expect(frame)
      .toExist()
      .expectMount(ObserveNearViewport({ rootMargin: "300px 0px" }))
      .expectMount(FollowArtifactHeight());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the call that makes a page is named by its title", () => {
  Effect.gen(function* () {
    const item = toolCall(SHOW_ARTIFACT_CALL, { title: "ビルド時間", html: "<p>1</p>" });
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo", mentionable: [] });
    s.expect(Locator.text("Created view")).toExist().expect(Locator.text("ビルド時間")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
  expect(SHOW_ARTIFACT_CALL).toBe("mcp__hiramake__show_artifact");
});
