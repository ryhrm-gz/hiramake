import { expect, test } from "bun:test";
import { MenuAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { menuItem, ShowMenu } from "../../src/components/kit/lib/ShowMenu";
import { SelectMenu, SelectMenuEvents } from "../../src/components/kit/SelectMenu";
import { mountArgs } from "./lib/scene";

const options = [
  { value: "a", label: "Apples" },
  { value: "b", label: "Pears" },
];
const button = HtmlLocator.role("button", { name: "Fruit: Apples" });

test("a select shows what is picked, and has the app show the others from one press to the next", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SelectMenu, { label: "Fruit", value: "a", groups: [options] });
    s.expect(button).toHaveText("Apples");
    expect(mountArgs(s.view, ShowMenu)).toBeUndefined();
    s.click(button);
    const shown = mountArgs(s.view, ShowMenu)!;
    s.expectMount(ShowMenu(shown));
    expect(shown.menu.groups).toEqual([[menuItem({ ...options[0]!, picked: true }), menuItem(options[1]!)]]);
    s.click(button);
    expect(mountArgs(s.view, ShowMenu)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a select closes with a pick, and tells only of another option", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SelectMenu, { label: "Fruit", value: "a", groups: [options] });
    s.click(button)
      .mounted(ShowMenu, MenuAction.Picked({ value: "b" }))
      .emitted(SelectMenuEvents.Picked({ value: "b" }));
    expect(mountArgs(s.view, ShowMenu)).toBeUndefined();
    for (const action of [MenuAction.Picked({ value: "a" }), MenuAction.Closed()]) {
      s.click(button).mounted(ShowMenu, action).expectNone();
      expect(mountArgs(s.view, ShowMenu)).toBeUndefined();
    }
  }).pipe(Effect.scoped, Effect.runSync);
});
