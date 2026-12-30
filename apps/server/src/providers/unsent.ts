import type { AppEvent, ProviderError, ThreadState } from "@hiramake/protocol";

/**
 * Why the next message in the thread's queue could not be sent after its last turn, or null if none failed. `events` are
 * all of the thread. It stays in the queue with those behind it, until the user sends or removes it or another turn
 * completes.
 */
export const whyUnsent = (
  { queuedMessages }: Pick<ThreadState, "queuedMessages">,
  events: ReadonlyArray<AppEvent>,
): string | null => {
  // The user may have taken it out of the queue.
  if (queuedMessages.length === 0) return null;
  const end = events.findLastIndex((event) => event._tag === "TurnCompleted");
  const failure = events
    .slice(end + 1)
    .findLast((event): event is typeof ProviderError.Type => event._tag === "ProviderError" && event.unsent === true);
  return failure?.message ?? null;
};
