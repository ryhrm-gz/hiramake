import { Clock, Context, Duration, Effect, Layer, Stream } from "effect";
import {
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
import { UsageService } from "./UsageService";

/** How often the threads that are to stop are looked at. `UsageService` decides how often an agent is asked. */
const LOOK_EVERY = Duration.seconds(20);
const GRACE = Duration.toMillis(Duration.minutes(USAGE_STOP_GRACE_MINUTES));

/** Its agent works, or one that works for it does. */
const isAtWork = ({ status, delegates }: ThreadState): boolean => status === "running" || delegates.length > 0;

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

const resetTime = (resetsAt: string | null): number => (resetsAt === null ? Infinity : Date.parse(resetsAt));

/** Whether what is left is known to be over every line. */
const isClear = ({ lines }: UsageStop, model: string | null, windows: ReadonlyArray<UsageWindow>): boolean =>
  lines.every((line) => {
    const left = leftAt(line, model, windows);
    return left !== undefined && left.remaining > line.remaining;
  });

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

      const follow = Effect.fn("UsageStops.follow")(function* (threadId: string) {
        const thread = yield* threadOf(threadId);
        if (thread === undefined || thread.usageStop === null) return;
        const { usageStop: stop, provider, model } = thread;
        const { reached } = stop;
        if (reached !== null && isAtWork(thread)) {
          const waited = (yield* Clock.currentTimeMillis) - Date.parse(reached.at);
          // Once its turn is over, nothing goes on for it either.
          if (thread.status === "idle" || waited >= GRACE) yield* endWork(thread);
          return;
        }
        if (reached === null && !isAtWork(thread)) return;
        if (reached !== null) {
          if (!stop.resume) return;
          if (reached.resetsAt !== null && Date.parse(reached.resetsAt) > (yield* Clock.currentTimeMillis)) return;
        }
        const { windows } = yield* usage.read(provider, { watched: true });
        // That can take a while, in which the user may have changed their mind.
        if ((yield* threadOf(threadId))?.usageStop !== stop) return;
        if (reached === null) {
          const line = reachedLine(stop, model, windows);
          if (line !== undefined) yield* tell(threadId, { _tag: "Reached", ...line });
        } else if (isClear(stop, model, windows)) {
          yield* tell(threadId, { _tag: "Reset", window: reached.window });
        }
      });

      const all = Stream.tick(LOOK_EVERY).pipe(
        Stream.mapEffect(() => store.workspace),
        Stream.flatMap(({ threads }) =>
          Stream.fromIterable([...threads.values()].filter(({ usageStop }) => usageStop !== null)),
        ),
        Stream.map(({ threadId }) => threadId),
      );
      const ended = store.live.pipe(
        Stream.filter(({ event }) => event._tag === "TurnCompleted"),
        Stream.flatMap(({ event }) => (event._tag === "TurnCompleted" ? Stream.succeed(event.threadId) : Stream.empty)),
      );
      // One after the other, so that no agent is told the same twice.
      yield* Stream.merge(all, ended).pipe(
        Stream.runForEach((threadId) =>
          follow(threadId).pipe(
            Effect.catchCause((cause) => Effect.logWarning("Could not follow the usage stop of a thread", cause)),
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      return UsageStops.of({
        set: (threadId, { lines, resume }) => change(threadId, () => ({ lines, resume, reached: null })),
        clear: (threadId) => change(threadId, () => null),
        setResume: (threadId, resume) =>
          change(threadId, (stop) => (stop === null || stop.resume === resume ? stop : { ...stop, resume })),
        continueNow: (threadId) => tell(threadId, { _tag: "Continued" }),
      });
    }),
  );
}
