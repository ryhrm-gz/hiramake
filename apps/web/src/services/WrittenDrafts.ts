import { Context, Effect, Stream, SubscriptionRef } from "effect";

/**
 * The composers with something in them, by their tabs' ids. One is there twice for a moment, while another takes its
 * place. A Reference, so neither side needs a Layer for it.
 */
const WrittenDrafts = Context.Reference<SubscriptionRef.SubscriptionRef<ReadonlyArray<string>>>(
  "hiramake/web/WrittenDrafts",
  { defaultValue: () => Effect.runSync(SubscriptionRef.make<ReadonlyArray<string>>([])) },
);

/** Tells that something is in the composer of the tab `tabId`, for as long as the stream runs. */
export const tellWritten = (tabId: string): Stream.Stream<never> =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.tap(WrittenDrafts, (drafts) => SubscriptionRef.update(drafts, (ids) => [...ids, tabId])),
      (drafts) =>
        SubscriptionRef.update(drafts, (ids) => {
          const index = ids.indexOf(tabId);
          return ids.filter((_, at) => at !== index);
        }),
    ),
  );

/** Whether something is in the composer of the tab `tabId`, now and whenever that changes, also while it is off the screen. */
export const isWritten = (tabId: string): Stream.Stream<boolean> =>
  Stream.unwrap(
    Effect.map(WrittenDrafts, (drafts) =>
      SubscriptionRef.changes(drafts).pipe(
        Stream.map((ids) => ids.includes(tabId)),
        Stream.changes,
      ),
    ),
  );

/** Whether something is in any composer, now and whenever that changes. */
export const isAnyWritten: Stream.Stream<boolean> = Stream.unwrap(
  Effect.map(WrittenDrafts, (drafts) =>
    SubscriptionRef.changes(drafts).pipe(
      Stream.map((ids) => ids.length > 0),
      Stream.changes,
    ),
  ),
);
