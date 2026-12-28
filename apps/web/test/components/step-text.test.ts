import { test } from "bun:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { StepText, StepTextMessage } from "../../src/components/thread/StepText";

const leaving = Locator.attr("aria-hidden", "true");

test("the next step takes the place of the one before it, and those that follow at once only change the text", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(StepText, { text: "思考中" });
    s.expect(leaving)
      .toBeAbsent()
      .props({ text: "検索中 toCsv" })
      .expect(leaving)
      .toHaveText("思考中")
      .props({ text: "実行中 $ bun test" })
      .expect(leaving)
      .toHaveText("思考中")
      .expect(Locator.text("実行中 $ bun test"))
      .toExist()
      .subscription("reveal", StepTextMessage.FinishedReveal())
      .expect(leaving)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});
