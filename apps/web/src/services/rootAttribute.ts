import { Effect, Queue, Stream } from "effect";

/** What `read` makes of an attribute that the app sets on the page's root: at first, and after each change to it. */
export const rootAttribute = <A>(name: `data-${string}`, read: () => A): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const report = () => Queue.offerUnsafe(queue, read());
        const observer = new MutationObserver(report);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: [name] });
        report();
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ),
  );

/**
 * Each value the app gives the attribute, by its name in `dataset`. It is taken from there, so that the page does not
 * follow it once more when it is loaded anew.
 */
export const takenAttribute = (key: "openThread" | "openPullRequest"): Stream.Stream<string> =>
  rootAttribute(`data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, () => {
    const { dataset } = document.documentElement;
    const value = dataset[key] ?? null;
    delete dataset[key];
    return value;
  }).pipe(Stream.filter((value) => value !== null));
