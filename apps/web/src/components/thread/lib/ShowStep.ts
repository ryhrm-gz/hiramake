import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";

/** Scrolls the list so that its row `index` is in its middle, now and whenever that is another; null leaves it. */
export const ShowStep = Mount.make(
  "ShowStep",
  { args: { index: Schema.NullOr(Schema.Int) } },
  (list: HTMLElement, _, changes) =>
    changes.pipe(
      Stream.runForEach(({ index }) =>
        Effect.sync(() => {
          const row = index === null ? undefined : list.children[index];
          if (row === undefined) return;
          const { top, height } = row.getBoundingClientRect();
          // Not `scrollIntoView`, which would scroll what is around the list too.
          list.scrollTop += top + height / 2 - (list.getBoundingClientRect().top + list.clientHeight / 2);
        }),
      ),
      Effect.as(Component.noop),
    ),
);
