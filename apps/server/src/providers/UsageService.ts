import { Clock, Context, Duration, Effect, Layer, Semaphore, Stream } from "effect";
import type { ProviderKind, ProviderUsage } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { AntigravityAdapter } from "./AntigravityAdapter";
import { ClaudeAdapter } from "./ClaudeAdapter";
import { GrokAdapter } from "./GrokAdapter";
import type { ProviderAdapter } from "./ProviderAdapter";

/** Each read may start a process of the agent, so there is at most one in this time. */
const MIN_AGE = Duration.toMillis("1 minute");
/** The user may also use the agent elsewhere, and a turn uses more while it runs. */
const MAX_AGE = Duration.toMillis("5 minutes");
/** Longest wait between retries while reads keep failing. */
const MAX_RETRY = Duration.toMillis("15 minutes");

const nothing: ProviderUsage = { windows: [], error: null };

interface Reading {
  readonly usage: ProviderUsage;
  /** When the read finished. */
  readonly at: number;
  /** How many reads in a row failed. */
  readonly failures: number;
}

const retryWait = (failures: number) => Math.min(MIN_AGE * 2 ** (failures - 1), MAX_RETRY);

/** What is used of the user's plan with each agent, read again only when it may have changed. */
export class UsageService extends Context.Service<
  UsageService,
  {
    /** `watched`: something waits for it to change, so it is no older than an agent may be asked for it. */
    read(provider: ProviderKind, options?: { readonly watched?: boolean | undefined }): Effect.Effect<ProviderUsage>;
  }
>()("hiramake/server/providers/UsageService") {
  static readonly layer = Layer.effect(
    UsageService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const adapters: Readonly<Record<ProviderKind, ProviderAdapter>> = {
        claude: yield* ClaudeAdapter,
        antigravity: yield* AntigravityAdapter,
        grok: yield* GrokAdapter,
      };
      const locks: Readonly<Record<ProviderKind, Semaphore.Semaphore>> = {
        claude: yield* Semaphore.make(1),
        antigravity: yield* Semaphore.make(1),
        grok: yield* Semaphore.make(1),
      };
      const readings = new Map<ProviderKind, Reading>();
      const lastTurnEnds = new Map<ProviderKind, number>();

      yield* store.live.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* ({ event }) {
            if (event._tag !== "TurnCompleted") return;
            const thread = (yield* store.workspace).threads.get(event.threadId);
            if (thread !== undefined) lastTurnEnds.set(thread.provider, yield* Clock.currentTimeMillis);
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      const isCurrent = (provider: ProviderKind, { usage, failures, at }: Reading, now: number, watched: boolean) => {
        const age = now - at;
        if (failures > 0) return age < retryWait(failures);
        // Once a window's reset time has passed, don't serve the pre-reset reading for the rest of MIN_AGE.
        if (
          watched &&
          usage.windows.some(
            ({ resetsAt }) => resetsAt !== null && Date.parse(resetsAt) <= now && at < Date.parse(resetsAt),
          )
        ) {
          return false;
        }
        if (age < MIN_AGE) return true;
        return !watched && age < MAX_AGE && (lastTurnEnds.get(provider) ?? 0) < at;
      };

      const ask = (provider: ProviderKind, before: ProviderUsage): Effect.Effect<ProviderUsage> => {
        const adapter = adapters[provider];
        return adapter.checkInstalled.pipe(
          Effect.matchEffect({
            onFailure: () => Effect.succeed(nothing),
            onSuccess: () =>
              adapter.readUsage.pipe(
                Effect.matchEffect({
                  onSuccess: (windows) => Effect.succeed<ProviderUsage>({ windows, error: null }),
                  onFailure: ({ message }) =>
                    Clock.currentTimeMillis.pipe(
                      Effect.map((now): ProviderUsage => ({
                        windows: before.windows.filter(
                          ({ resetsAt }) => resetsAt === null || Date.parse(resetsAt) > now,
                        ),
                        error: message,
                      })),
                    ),
                }),
              ),
          }),
        );
      };

      const read = Effect.fn("UsageService.read")(function* (provider: ProviderKind, watched: boolean) {
        const now = yield* Clock.currentTimeMillis;
        const last = readings.get(provider);
        if (last !== undefined && isCurrent(provider, last, now, watched)) return last.usage;
        const usage = yield* ask(provider, last?.usage ?? nothing);
        const at = yield* Clock.currentTimeMillis;
        const failures = usage.error === null ? 0 : (last?.failures ?? 0) + 1;
        readings.set(provider, { usage, at, failures });
        return usage;
      });

      return UsageService.of({
        read: (provider, { watched = false } = {}) =>
          Semaphore.withPermits(locks[provider], 1)(read(provider, watched)),
      });
    }),
  );
}
