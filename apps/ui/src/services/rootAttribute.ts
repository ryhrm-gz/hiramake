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
