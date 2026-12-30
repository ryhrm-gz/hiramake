import { BunHttpServer } from "@effect/platform-bun";
import { Effect, Fiber, Layer, Stream } from "effect";
import { HttpMiddleware, HttpRouter } from "effect/http";
import { serverMessages } from "../host/ServerLanguage";
import { EventStreams } from "../http/EventStreams";
import { HttpLive } from "../http/Http";
import * as RequestGuard from "../http/RequestGuard";
import * as WebFiles from "../http/WebFiles";
import { MobileAccess } from "./MobileAccess";

export interface MobileListenerOptions {
  /** The folder with the built page. */
  readonly web: string;
  readonly hostname?: string;
}

/**
 * A phone may be far away, so the page and what it reads come to it smaller. Not the event streams: what is compressed
 * is held back until there is enough of it.
 */
const compression = HttpMiddleware.compression({
  algorithms: ["gzip"],
  compressible: (type) => /^(text\/(?!event-stream)|application\/json)/.test(type),
});

/** The same routes as on the main port, over TLS and for phones only. */
const server = Effect.fnUntraced(function* ({ web, hostname = "0.0.0.0" }: MobileListenerOptions) {
  const access = yield* MobileAccess;
  const { key, cert } = yield* access.identity;
  return HttpRouter.serve(
    Layer.mergeAll(
      HttpLive,
      WebFiles.layer(web),
      HttpRouter.middleware(compression, { global: true }),
      // The phone's page talks to the phone itself, which passes it on: that is the host and the origin it names.
      RequestGuard.layer({
        tokens: access.tokens,
        webOrigin: undefined,
        hostname: "127.0.0.1",
        phones: { seen: access.seen },
      }),
    ),
    { disableLogger: true, disableListenLog: true },
  ).pipe(
    Layer.tap(() => EventStreams.use((streams) => Effect.addFinalizer(() => streams.closeAll))),
    Layer.provide(EventStreams.layer),
    Layer.provide(
      BunHttpServer.layer({
        port: access.port,
        hostname,
        tls: { key, cert },
        // A phone that was removed is not waited for.
        gracefulShutdownTimeout: "200 millis",
        idleTimeout: 0,
      }),
    ),
  );
}, Layer.unwrap);

/** The port for phones, open while the user has it on. */
export const MobileListener = {
  layer: (options: MobileListenerOptions) =>
    Layer.effectDiscard(
      Effect.gen(function* () {
        const access = yield* MobileAccess;
        const listen = Effect.gen(function* () {
          // With none of the main port's layers, or its routes would be taken for those of this one.
          yield* Layer.buildWithMemoMap(server(options), yield* Layer.makeMemoMap, yield* Effect.scope);
          yield* access.setStatus("ready");
          return yield* Effect.never;
        }).pipe(
          Effect.scoped,
          Effect.catchCause(() =>
            access.setStatus("failed", serverMessages()("mobile.portTaken", { port: String(access.port) })),
          ),
          // Whatever has it may let go of it, as the server that this one replaces.
          Effect.andThen(Effect.sleep("3 seconds")),
          Effect.forever,
        );
        const scope = yield* Effect.scope;
        let open: Fiber.Fiber<never> | null = null;
        yield* access.listening.pipe(
          Stream.runForEach(
            Effect.fnUntraced(function* ({ enabled }) {
              if (open !== null) yield* Fiber.interrupt(open);
              open = enabled ? yield* Effect.forkIn(listen, scope) : null;
            }),
          ),
          Effect.forkIn(scope),
        );
      }),
    ),
};
