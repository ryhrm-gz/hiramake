import { Clock, Context, Duration, Effect, Layer, Stream } from "effect";
import {
  isAtWork,
  type ThreadState,
  USAGE_STOP_GRACE_MINUTES,
  type UsageLine,
  type UsageNote,
  type UsageStop,
  type UsageWindow,
  usageWindowFor,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { ProviderService, type SendError } from "./ProviderService";
import { exhaustedWindowFor, resetTime } from "./usageLimit";
import { UsageService } from "./UsageService";

/** How often the threads that are to stop are looked at. `UsageService` decides how often an agent is asked. */
const LOOK_EVERY = Duration.seconds(20);
const GRACE = Duration.toMillis(Duration.minutes(USAGE_STOP_GRACE_MINUTES));
/** Minimum cooldown and exponential backoff cap when retrying a hard usage-limit stop (`remaining === 0`). */
const MIN_RETRY_MILLIS = Duration.toMillis(Duration.minutes(1));
const MAX_RETRY_MILLIS = Duration.toMillis(Duration.minutes(15));

type Reached = NonNullable<UsageStop["reached"]>;

const retryDelayMillis = (attempt: number): number => Math.min(MIN_RETRY_MILLIS * 2 ** attempt, MAX_RETRY_MILLIS);

/** What is left of the window of a line, or undefined while that is not known. */
export const leftAt = (
  { window }: Pick<UsageLine, "window">,
  model: string | null,
  windows: ReadonlyArray<UsageWindow>,
): { readonly remaining: number; readonly resetsAt: string | null } | undefined => {
  const found = usageWindowFor(windows, window, model);
  return found === undefined ? undefined : { remaining: 100 - found.usedPercent, resetsAt: found.resetsAt };
};

/** The line that is reached. Of several it is the one whose window starts over last, as nothing goes on before that. */
const reachedLine = ({ lines }: UsageStop, model: string | null, windows: ReadonlyArray<UsageWindow>) =>
  lines
    .flatMap((line) => {
      const left = leftAt(line, model, windows);
      return left !== undefined && left.remaining <= line.remaining ? [{ ...line, resetsAt: left.resetsAt }] : [];
    })
    .toSorted((a, b) => resetTime(b.resetsAt) - resetTime(a.resetsAt))[0];

/**
 * Earliest time a hard-limit stop (`remaining === 0`) may attempt to resume. Without a reset still to come, or after
 * another rejection, it backs off, so that an error that persists is not retried in a loop.
 */
const earliestHardLimitResumeAt = (reached: Reached, retries: number): number => {
  const reachedAt = Date.parse(reached.at);
  const resetsAt = reached.resetsAt === null ? null : Date.parse(reached.resetsAt);
  if (resetsAt !== null && resetsAt > reachedAt) {
    return retries === 0 ? resetsAt : Math.max(resetsAt, reachedAt + retryDelayMillis(retries - 1));
  }
  return reachedAt + retryDelayMillis(retries);
};

/** Whether the usage windows and cooldown confirm the stop has cleared and the thread may go on. */
const isClear = (
  { lines, reached }: Pick<UsageStop, "lines"> & { readonly reached: Reached },
  model: string | null,
  windows: ReadonlyArray<UsageWindow>,
  now: number,
  retries: number,
): boolean => {
  const linesClear = lines.every((line) => {
    const left = leftAt(line, model, windows);
    return left !== undefined && left.remaining > line.remaining;
  });
  if (!linesClear) return false;
  if (reached.remaining > 0) return true;
  if (now < earliestHardLimitResumeAt(reached, retries)) return false;
  if (reached.window === null) return exhaustedWindowFor(windows, model) === undefined;
  const left = leftAt({ window: reached.window }, model, windows);
  return left === undefined || left.remaining > 0;
};

/** Whether the provider refused a turn without telling which window ran out, or when it starts over. */
const lacksDetails = ({ remaining, window, resetsAt }: Reached): boolean =>
  remaining === 0 && (window === null || resetsAt === null);

/** `reached` with the details it lacks, as far as the usage windows tell them. */
const enriched = (reached: Reached, model: string | null, windows: ReadonlyArray<UsageWindow>): Reached => {
  if (!lacksDetails(reached)) return reached;
  const fromWindow = reached.window === null ? undefined : leftAt({ window: reached.window }, model, windows);
  const exhausted = exhaustedWindowFor(windows, model);
  const window = reached.window ?? exhausted?.window ?? null;
  const resetsAt = reached.resetsAt ?? fromWindow?.resetsAt ?? exhausted?.resetsAt ?? null;
  return window === reached.window && resetsAt === reached.resetsAt ? reached : { ...reached, window, resetsAt };
};

/**
 * Stops the threads that are to stop before the user's plan is used up (`ThreadState.usageStop`). It is the server that
 * watches for that and not the agent, which would forget to while it works, and use up more by looking.
 *
 * At a line the agent is told to leave its work in order. If that takes it too long its turn is ended. With `resume` it
 * is told to go on once the window has started over.
 */
export class UsageStops extends Context.Service<
  UsageStops,
  {
    /** In place of any stop that the thread had. */
    set(threadId: string, stop: Pick<UsageStop, "lines" | "resume">): Effect.Effect<void>;
    clear(threadId: string): Effect.Effect<void>;
    setResume(threadId: string, resume: boolean): Effect.Effect<void>;
    /** Has the agent of a thread that was stopped go on, and the thread no longer stop. */
    continueNow(threadId: string): Effect.Effect<void, SendError>;
  }
>()("hiramake/server/providers/UsageStops") {
  static readonly layer = Layer.effect(
    UsageStops,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const providers = yield* ProviderService;
      const usage = yield* UsageService;
      /** Consecutive auto-resume attempts for hard-limit stops, reset once a turn ends without another limit hit. */
      const hardLimitRetries = new Map<string, number>();

      const threadOf = (threadId: string) => Effect.map(store.workspace, ({ threads }) => threads.get(threadId));

      const change = (threadId: string, next: (stop: UsageStop | null) => UsageStop | null) =>
        store.appendFrom(({ threads }) => {
          const thread = threads.get(threadId);
          if (thread === undefined) return [];
          const stop = next(thread.usageStop);
          return stop === thread.usageStop ? [] : [{ _tag: "UsageStopChanged", threadId, stop }];
        });

      const tell = (threadId: string, note: UsageNote) => providers.steerTurn(threadId, { text: "", usage: note });

      const endWork = Effect.fnUntraced(function* ({ threadId, status, delegates }: ThreadState) {
        // The delegates first: the agent would go on with the report of one that is done meanwhile.
        const running = status === "running" ? [...delegates, threadId] : delegates;
        yield* Effect.forEach(running, (id) => Effect.ignore(providers.interrupt(id)), { discard: true });
      });

      const follow = Effect.fn("UsageStops.follow")(function* (threadId: string, enrich: boolean) {
        const thread = yield* threadOf(threadId);
        if (thread === undefined || thread.usageStop === null) return;
        const { usageStop: stop, provider, model } = thread;
        const { reached } = stop;
        if (reached !== null && isAtWork(thread)) {
          // Only proactive stop-at interrupts the running turn or its delegates; a hard limit already ended the turn,
          // and any delegate may be running on another provider.
          if (reached.remaining === 0) return;
          const waited = (yield* Clock.currentTimeMillis) - Date.parse(reached.at);
          // Once its turn is over, nothing goes on for it either.
          if (thread.status === "idle" || waited >= GRACE) yield* endWork(thread);
          return;
        }
        if (reached === null && (stop.lines.length === 0 || !isAtWork(thread))) return;
        if (reached !== null && !(enrich && lacksDetails(reached))) {
          if (!stop.resume) return;
          const now = yield* Clock.currentTimeMillis;
          const retries = hardLimitRetries.get(threadId) ?? 0;
          const waitingForReset =
            reached.remaining > 0
              ? reached.resetsAt !== null && Date.parse(reached.resetsAt) > now
              : now < earliestHardLimitResumeAt(reached, retries);
          if (waitingForReset) return;
        }
        const { windows } = yield* usage.read(provider, { watched: true });
        // That can take a while, in which the user may have changed their mind.
        if ((yield* threadOf(threadId))?.usageStop !== stop) return;
        if (reached === null) {
          const line = reachedLine(stop, model, windows);
          if (line !== undefined) yield* tell(threadId, { _tag: "Reached", ...line });
          return;
        }
        const known = enriched(reached, model, windows);
        if (known !== reached) {
          yield* change(threadId, (current) => (current === stop ? { ...stop, reached: known } : current));
        }
        if (!stop.resume) return;
        const now = yield* Clock.currentTimeMillis;
        const retries = hardLimitRetries.get(threadId) ?? 0;
        if (isClear({ lines: stop.lines, reached: known }, model, windows, now, retries)) {
          if (known.remaining === 0) hardLimitRetries.set(threadId, retries + 1);
          yield* tell(threadId, { _tag: "Reset", window: known.window });
        }
      });

      const all = Stream.tick(LOOK_EVERY).pipe(
        Stream.mapEffect(() => store.workspace),
        Stream.flatMap(({ threads }) =>
          Stream.fromIterable([...threads.values()].filter(({ usageStop }) => usageStop !== null)),
        ),
        Stream.map(({ threadId }) => ({ threadId, enrich: false })),
      );
      const live = store.live.pipe(
        Stream.flatMap(({ event }) => {
          if (event._tag === "TurnCompleted") {
            if (event.usageLimit === undefined) hardLimitRetries.delete(event.threadId);
            return Stream.succeed({ threadId: event.threadId, enrich: event.usageLimit !== undefined });
          }
          if (event._tag === "TurnStarted" && event.usage?._tag !== "Reset") {
            hardLimitRetries.delete(event.threadId);
          }
          if (event._tag === "UsageStopChanged" && event.stop?.resume === true && event.stop.reached !== null) {
            return Stream.succeed({ threadId: event.threadId, enrich: false });
          }
          return Stream.empty;
        }),
      );
      // One after the other, so that no agent is told the same twice.
      yield* Stream.merge(all, live).pipe(
        Stream.runForEach(({ threadId, enrich }) =>
          follow(threadId, enrich).pipe(
            Effect.catchCause((cause) => Effect.logWarning("Could not follow the usage stop of a thread", cause)),
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      return UsageStops.of({
        set: (threadId, { lines, resume }) => change(threadId, () => ({ lines, resume, reached: null })),
        clear: (threadId) =>
          Effect.suspend(() => {
            hardLimitRetries.delete(threadId);
            return change(threadId, () => null);
          }),
        setResume: (threadId, resume) =>
          change(threadId, (stop) => (stop === null || stop.resume === resume ? stop : { ...stop, resume })),
        continueNow: (threadId) =>
          Effect.suspend(() => {
            hardLimitRetries.delete(threadId);
            return tell(threadId, { _tag: "Continued" });
          }),
      });
    }),
  );
}
