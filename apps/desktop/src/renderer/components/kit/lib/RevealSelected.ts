import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";

/**
 * Keeps the selected item of a scrolling strip in view: it scrolls to the item when the item mounts
 * selected, becomes selected, or changes its label (and so its width) while selected.
 */
export const RevealSelected = Mount.make(
  "RevealSelected",
  { args: { selected: Schema.Boolean, label: Schema.String } },
  (node: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ selected }) =>
      Effect.sync(() => {
        // TestHost's elements have no layout, so they have no `scrollIntoView` either.
        if (selected) node.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }),
    ).pipe(Effect.as(Component.noop)),
);
