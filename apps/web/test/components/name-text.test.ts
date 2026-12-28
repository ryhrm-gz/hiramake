import { test } from "bun:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { NameText, NameTextMessage } from "../../src/components/kit/NameText";

const leaving = Locator.attr("aria-hidden", "true");

test("the name that was being made takes the place of the text before it, which stays while it goes", () => {
  const request = "一覧を CSV で書き出せるようにして";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NameText, { text: request, naming: true });
    s.expect(leaving)
      .toBeAbsent()
      .props({ text: "CSV の書き出し", naming: false })
      .expect(leaving)
      .toHaveText(request)
      .expect(Locator.text("CSV の書き出し"))
      .toExist()
      .subscription("reveal CSV の書き出し", NameTextMessage.FinishedReveal())
      .expect(leaving)
      .toBeAbsent()
      // Such as one that the user gave it.
      .props({ text: "CSV", naming: false })
      .expect(leaving)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a name may come a moment after the naming is over, but not much later", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NameText, { text: "quiet-maple", naming: false });
    s.props({ text: "quiet-maple", naming: true })
      .props({ text: "quiet-maple", naming: false })
      .props({ text: "feat/export-csv", naming: false })
      .expect(leaving)
      .toHaveText("quiet-maple");

    const failed = yield* HtmlScene.make(NameText, { text: "quiet-maple", naming: true });
    failed
      .props({ text: "quiet-maple", naming: false })
      .subscription("expect", NameTextMessage.StoppedExpecting())
      .props({ text: "main", naming: false })
      .expect(leaving)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});
