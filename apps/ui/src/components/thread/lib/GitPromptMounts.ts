import { GitPromptAction, type GitPromptState } from "@hiramake/protocol/window";
import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { placeChanges, showPart, windowActions } from "../../app/lib/windowParts";

/**
 * Has the app show the prompt at the element, which is as large as the button that opened it, for as long as the element
 * is there. Reports when it is to close: the user did so in the app, or scrolls, or the button has gone out of view.
 */
export const ShowGitPrompt = Mount.makeStream(
  "ShowGitPrompt",
  { args: { id: Schema.String, text: Schema.String } },
  (element: HTMLElement, { id }, changes) =>
    Stream.mergeAll(
      [
        windowActions("GitPrompt", id, GitPromptAction),
        scrolledAway(element),
        showPart(
          "GitPrompt",
          Stream.zipLatestWith(changes, placeChanges(element), ({ text }, button) => ({
            state: { text, button } satisfies GitPromptState,
          })),
          id,
        ),
      ],
      { concurrency: "unbounded" },
    ),
);

const scrolledAway = (element: HTMLElement): Stream.Stream<GitPromptAction> =>
  Stream.callback<GitPromptAction>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const close = () => Queue.offerUnsafe(queue, GitPromptAction.Closed());
        const listening = new AbortController();
        // Not `scroll`, which also comes when the timeline grows.
        document.addEventListener("wheel", close, { capture: true, passive: true, signal: listening.signal });
        const observer = new IntersectionObserver((entries) => {
          if (!entries.at(-1)!.isIntersecting) close();
        });
        observer.observe(element);
        return () => {
          listening.abort();
          observer.disconnect();
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  );
