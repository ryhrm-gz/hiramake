import { type GitSpan, type GitTurn, messageTitle } from "@hiramake/protocol";
import type { StoredTurnEvent } from "../store/EventStore";
import type { TurnTrees } from "./TurnCheckpoints";

/** From when to when a turn ran, or none did. */
export type Period = GitSpan &
  (
    | Pick<GitTurn, "_tag" | "threadId" | "turnId" | "startedAt" | "running" | "title" | "gitAction">
    | { readonly _tag: "Between" }
  );

type Started = Extract<StoredTurnEvent["event"], { readonly _tag: "TurnStarted" }>;

/** What the user wrote, or another agent did for them. The server's own words say nothing of what the turn is for. */
const titleOf = (event: Started): string | null =>
  event.gitAction !== undefined ||
  event.usage !== undefined ||
  event.report !== undefined ||
  (event.project !== undefined && event.project._tag !== "Request")
    ? null
    : messageTitle(event);

/**
 * The turns of all threads in a folder and the times between them, the newest first. `events` are theirs in the order
 * they came, `kept` what was kept of the folder at each, and `now` is the folder's tree.
 */
export const periodsOf = (
  events: ReadonlyArray<StoredTurnEvent>,
  {
    kept,
    now,
    isRunning,
  }: {
    readonly kept: ReadonlyMap<string, ReadonlyMap<string, TurnTrees>>;
    readonly now: string;
    readonly isRunning: (threadId: string, turnId: string) => boolean;
  },
): ReadonlyArray<Period> => {
  const periods: Array<Period> = [];
  /** Where the turns that are not over are in `periods`, by their threads. */
  const open = new Map<string, number>();
  /** The folder when the last turn ended, while none runs. Undefined where nobody knows. */
  let rested: string | undefined;

  const end = (threadId: string, to: string) => {
    const at = open.get(threadId);
    if (at === undefined) return;
    periods[at] = { ...periods[at]!, to };
    open.delete(threadId);
  };

  for (const { event, at } of events) {
    const { threadId, turnId } = event;
    const trees = kept.get(threadId)?.get(turnId);
    if (event._tag === "TurnCompleted") {
      if (!open.has(threadId)) continue;
      // The checkpoint of the end is taken a moment after it.
      end(threadId, trees?.end ?? now);
      rested = open.size === 0 ? (trees?.end ?? now) : undefined;
      continue;
    }
    if (trees === undefined) {
      rested = undefined;
      continue;
    }
    // One that was cut short with the server never ended.
    end(threadId, trees.start);
    if (open.size === 0 && rested !== undefined) periods.push({ _tag: "Between", from: rested, to: trees.start });
    rested = undefined;
    open.set(threadId, periods.length);
    periods.push({
      _tag: "Turn",
      from: trees.start,
      to: now,
      threadId,
      turnId,
      startedAt: at,
      running: isRunning(threadId, turnId),
      title: titleOf(event),
      gitAction: event.gitAction ?? null,
    });
  }
  if (rested !== undefined) periods.push({ _tag: "Between", from: rested, to: now });
  return periods.filter(({ from, to }) => from !== to).reverse();
};
