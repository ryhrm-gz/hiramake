import { Clock, Context, Duration, Effect, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { PullRequestNotice, ThreadNotice } from "@hiramake/protocol";
import { PullRequestService } from "../git/PullRequestService";
import { collectOutput } from "../host/collectOutput";
import { serverMessages } from "../host/ServerLanguage";
import { notifications } from "../providers/notifications";
import { EventStore } from "../store/EventStore";
import { MobileAccess } from "./MobileAccess";
import { type PushMessage, type PushResult, sendPush } from "./apns";

type Notice = ThreadNotice | PullRequestNotice;

const LOOK_EVERY = Duration.seconds(5);
/** By then the user has been here all along, and seen it on this machine. */
const KEPT_FOR = Duration.hours(12);

/** How the app names what a notification is about (`NoticeSubject`). */
const subjectOf = (notice: Notice): string =>
  notice._tag === "ThreadNotice" ? `thread:${notice.threadId}` : `pullRequest:${notice.path}`;

const messageOf = (notice: Notice): PushMessage => ({
  title: notice.title,
  subtitle: `${serverMessages()(`notices.${notice.kind}`)} · ${notice.place}`,
  body: notice.text,
  subject: subjectOf(notice),
});

/** For how long nobody has touched this machine, and the way to Apple. Other ones in tests. */
export class PushOutlet extends Context.Service<
  PushOutlet,
  {
    readonly idle: Effect.Effect<Duration.Duration>;
    readonly send: (...args: Parameters<typeof sendPush>) => Effect.Effect<PushResult>;
  }
>()("hiramake/server/PushOutlet") {
  static readonly layer = Layer.effect(
    PushOutlet,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      return PushOutlet.of({
        idle: collectOutput(spawner, ChildProcess.make("/usr/sbin/ioreg", ["-r", "-c", "IOHIDSystem", "-d", "1"])).pipe(
          Effect.map(({ stdout }) => {
            const nanos = /"HIDIdleTime" = (\d+)/.exec(stdout)?.[1];
            // A machine with nothing to touch has nobody at it.
            return nanos === undefined ? Duration.infinity : Duration.nanos(BigInt(nanos));
          }),
          Effect.orElseSucceed(() => Duration.infinity),
        ),
        send: (...args) => Effect.promise(() => sendPush(...args).catch((): PushResult => "failed")),
      });
    }),
  );
}

/**
 * Tells the phones what the app on this machine tells the user, once they have been away from it for as long as they
 * set. What they have dealt with by then is left out.
 */
export const MobilePush = {
  layerWithoutOutlet: Layer.effectDiscard(
    Effect.gen(function* () {
      const access = yield* MobileAccess;
      const store = yield* EventStore;
      const pullRequests = yield* PullRequestService;
      const outlet = yield* PushOutlet;
      /** The last of each subject, until the user is away. */
      const waiting = new Map<string, { readonly notice: Notice; readonly at: number }>();

      const isOpen = Effect.fnUntraced(function* (notice: Notice) {
        if (notice._tag === "PullRequestNotice") return true;
        const thread = (yield* store.workspace).threads.get(notice.threadId);
        if (thread === undefined) return false;
        const isRequest = notice.kind === "approval" || notice.kind === "question";
        if (!isRequest) return thread.unread;
        const { threads } = yield* store.workspace;
        // One that works for the thread is shown in it.
        return [...threads.values()].some(
          (other) =>
            (other.threadId === notice.threadId || other.delegatedBy === notice.threadId) &&
            other.pendingApprovals.length > 0,
        );
      });

      const look = Effect.gen(function* () {
        if (waiting.size === 0) return;
        const push = yield* access.push;
        if (push === null) return waiting.clear();
        const now = yield* Clock.currentTimeMillis;
        for (const [subject, { at }] of waiting) if (now - at > Duration.toMillis(KEPT_FOR)) waiting.delete(subject);
        if (Duration.isLessThan(yield* outlet.idle, push.after)) return;
        for (const [subject, { notice }] of [...waiting]) {
          waiting.delete(subject);
          if (!(yield* isOpen(notice))) continue;
          yield* Effect.forEach(
            push.devices.filter((device) => device.push.kinds.includes(notice.kind)),
            Effect.fnUntraced(function* (device) {
              const result = yield* outlet.send(push.key, device.push, messageOf(notice));
              if (result === "gone") yield* access.forgetPushAddress(device.deviceId);
            }),
            { concurrency: "unbounded", discard: true },
          );
        }
      });

      yield* Stream.merge(notifications(store.stream), pullRequests.notices).pipe(
        Stream.runForEach((message) =>
          message._tag === "WaitingThreads"
            ? Effect.void
            : Effect.gen(function* () {
                if ((yield* access.push) === null) return;
                waiting.set(subjectOf(message), { notice: message, at: yield* Clock.currentTimeMillis });
              }),
        ),
        Effect.forkScoped,
      );
      yield* Effect.sleep(LOOK_EVERY).pipe(Effect.andThen(look), Effect.forever, Effect.forkScoped);
    }),
  ),
  get layer() {
    return this.layerWithoutOutlet.pipe(Layer.provide(PushOutlet.layer));
  },
};
