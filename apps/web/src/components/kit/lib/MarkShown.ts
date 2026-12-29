import { Effect } from "effect";
import { Component, Mount } from "effect/ui";

/**
 * Marks the element with `data-shown` once what is in it at first has its styles. So `group-data-shown/…:starting:…`
 * styles only what comes into it later, and what is only opened, as with another tab, is just there.
 */
export const MarkShown = Mount.make("MarkShown", {}, (element: HTMLElement) =>
  Effect.sync(() => {
    // This is what gives them their styles.
    element.getBoundingClientRect();
    element.setAttribute("data-shown", "");
    return Component.noop;
  }),
);
