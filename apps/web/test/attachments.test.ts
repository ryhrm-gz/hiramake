import { test } from "bun:test";
import { Effect, Layer, type Scope } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { AttachedImage } from "../src/components/thread/AttachedImage";
import { TimelineItemView } from "../src/components/thread/TimelineItem";
import { attachmentsLayer, sampleImage, sampleLog } from "../src/fixtures/attachments";
import { threadCommandsLayer } from "../src/fixtures/commands";
import { liveThreadsLayer } from "../src/fixtures/live";
import { userMessage } from "../src/fixtures/workspace";

const itemLayer = Layer.merge(
  threadCommandsLayer,
  liveThreadsLayer(() => []),
);

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>) =>
  effect.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);

test("a sent message shows its images and names its other files", () =>
  run(
    Effect.gen(function* () {
      const Item = TimelineItemView.pipe(Component.provide(itemLayer));
      const play = yield* HtmlPlay.make(Item, {
        item: userMessage("", { attachments: [sampleImage, sampleLog] }),
        provider: "claude",
        mentionable: [],
        cwd: "/repo",
      });
      yield* play.expect(HtmlLocator.role("img", { name: sampleImage.name })).toHaveAttribute("src", /^data:image/);
      yield* play.expect(HtmlLocator.role("list", { name: "Attachments" })).toHaveText(new RegExp(sampleLog.name));
    }),
  ));

test("clicking an attached image enlarges it, and another click closes it", () =>
  run(
    Effect.gen(function* () {
      const Image = AttachedImage.pipe(Component.provide(attachmentsLayer));
      const play = yield* HtmlPlay.make(Image, { attachment: sampleImage });
      const enlarged = HtmlLocator.role("dialog", { name: sampleImage.name });
      yield* play.expect(enlarged).toBeAbsent();
      yield* play.click(HtmlLocator.role("button", { name: `Enlarge ${sampleImage.name}` }));
      yield* play.expect(enlarged).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "Close enlarged image" }));
      yield* play.expect(enlarged).toBeAbsent();
    }),
  ));
