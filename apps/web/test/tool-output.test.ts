import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { CutToolOutput } from "../src/components/thread/ToolCallOutput";
import { sampleOutputPreview, toolOutputFailingLayer } from "../src/fixtures/toolOutputs";
import { FullToolOutput } from "../src/services/ToolOutputs";

const showAll = HtmlLocator.role("button", { name: "Show all" });
const props = { ...sampleOutputPreview, isError: false };

const play = (layer: Layer.Layer<FullToolOutput>) => HtmlPlay.make(CutToolOutput.pipe(Component.provide(layer)), props);

test("the whole of a cut output is loaded only once it is asked for", () =>
  Effect.gen(function* () {
    const asked: Array<number> = [];
    const p = yield* play(
      FullToolOutput.toLayer(({ seq }) =>
        Effect.sync(() => {
          asked.push(seq);
          return { output: "all of it" };
        }),
      ),
    );
    yield* p.expect(Locator.text("chars omitted", { exact: false })).toExist();
    expect(asked).toEqual([]);
    yield* p.click(showAll);
    yield* p.expect(Locator.text("all of it")).toExist();
    yield* p.expect(Locator.text("chars omitted", { exact: false })).toBeAbsent();
    yield* p.expect(showAll).toBeAbsent();
    expect(asked).toEqual([sampleOutputPreview.cut.seq]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test("the preview stays, with the reason, when the whole output can't be loaded", () =>
  Effect.gen(function* () {
    const p = yield* play(toolOutputFailingLayer("down"));
    yield* p.click(showAll);
    yield* p.expect(HtmlLocator.role("alert")).toHaveText(/down/);
    yield* p.expect(Locator.text("chars omitted", { exact: false })).toExist();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));
