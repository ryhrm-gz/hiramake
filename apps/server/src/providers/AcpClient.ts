import { type Cause, Deferred, Duration, Effect, Exit, Predicate, Queue, Schema, Scope, Stream } from "effect";
import { Ndjson } from "effect/encoding";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

export class AcpError extends Schema.TaggedError<AcpError>()("AcpError", {
  message: Schema.String,
  code: Schema.optional(Schema.Number),
}) {}

export interface AcpTransport {
  readonly send: (message: unknown) => Effect.Effect<void, AcpError>;
  readonly incoming: Stream.Stream<unknown, AcpError>;
  readonly close: Effect.Effect<void>;
  readonly stderrSummary?: () => string;
}

export type AcpTransportFactory = (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
}) => Effect.Effect<AcpTransport, AcpError>;

export interface AcpConnection {
  readonly request: (method: string, params?: unknown) => Effect.Effect<unknown, AcpError>;
  readonly notify: (method: string, params?: unknown) => Effect.Effect<void, AcpError>;
  readonly close: Effect.Effect<void>;
}

const MAX_STDERR_CHARS = 4096;

/**
 * How long an agent may take to end once it is told to, before it is killed with all it started. Without a limit, one
 * that does not end would keep the server from ending, too. It is long, as an agent that is cut off may lose what it
 * still had to save, but not so long that the app (`ServerProcess.swift`) would kill the server first.
 */
const FORCE_KILL_AFTER = Duration.seconds(3);

export const makeChildProcessTransport = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
): AcpTransportFactory =>
  Effect.fn("AcpClient.makeChildProcessTransport")(function* (input): Effect.fn.Return<AcpTransport, AcpError> {
    const scope = yield* Scope.make();
    const handle = yield* spawner
      .spawn(ChildProcess.make(input.command, [...input.args], { cwd: input.cwd, forceKillAfter: FORCE_KILL_AFTER }))
      .pipe(
        Scope.provide(scope),
        Effect.mapError((err) => new AcpError({ message: `Failed to spawn ${input.command}: ${String(err)}` })),
        Effect.onError(() => Scope.close(scope, Exit.void)),
      );

    const outQueue = yield* Queue.unbounded<string, Cause.Done>();
    let stderrBuf = "";

    yield* Stream.fromQueue(outQueue).pipe(
      Stream.encodeText,
      Stream.run(handle.stdin),
      Effect.ignore,
      Effect.forkIn(scope),
    );

    yield* handle.stderr.pipe(
      Stream.decodeText(),
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          stderrBuf = (stderrBuf + chunk).slice(-MAX_STDERR_CHARS);
        }),
      ),
      Effect.ignore,
      Effect.forkIn(scope),
    );

    const send = (message: unknown): Effect.Effect<void, AcpError> =>
      Queue.offer(outQueue, `${JSON.stringify(message)}\n`).pipe(
        Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail(new AcpError({ message: "ACP stdin closed" })))),
      );

    const incoming = handle.stdout.pipe(
      Stream.pipeThroughChannel(Ndjson.decode({ ignoreEmptyLines: true })),
      Stream.mapError((err) => new AcpError({ message: String(err) })),
    );

    const close = Effect.gen(function* () {
      yield* Effect.ignore(Queue.end(outQueue));
      yield* Scope.close(scope, Exit.void);
    });

    return {
      send,
      incoming,
      close,
      stderrSummary: () => stderrBuf.trim(),
    };
  });

const withStderr = (message: string, transport: AcpTransport): string => {
  const stderr = transport.stderrSummary?.() ?? "";
  return stderr !== "" ? `${message} (${stderr})` : message;
};

export const connectAcp = Effect.fn("AcpClient.connectAcp")(function* (options: {
  readonly transport: AcpTransport;
  readonly onNotification: (method: string, params: unknown) => Effect.Effect<void>;
  readonly onRequest: (method: string, params: unknown) => Effect.Effect<unknown, AcpError>;
  readonly onClosed: (error?: AcpError) => Effect.Effect<void>;
}): Effect.fn.Return<AcpConnection, never, Scope.Scope> {
  let nextId = 1;
  let closed = false;
  let transportClosed = false;
  const pending = new Map<string, Deferred.Deferred<unknown, AcpError>>();

  const closeTransport = Effect.gen(function* () {
    if (transportClosed) return;
    transportClosed = true;
    yield* Effect.ignore(options.transport.close);
  });

  const failPending = (err: AcpError) =>
    Effect.gen(function* () {
      const entries = Array.from(pending.values());
      pending.clear();
      yield* Effect.forEach(entries, (deferred) => Deferred.fail(deferred, err), { discard: true });
    });

  const close = Effect.gen(function* () {
    if (!closed) {
      closed = true;
      yield* failPending(new AcpError({ message: "ACP connection closed" }));
    }
    yield* closeTransport;
  });

  const request = Effect.fn("AcpClient.request")(function* (method: string, params?: unknown) {
    if (closed) {
      return yield* new AcpError({ message: "ACP connection is closed" });
    }
    const id = nextId++;
    const key = String(id);
    const deferred = yield* Deferred.make<unknown, AcpError>();
    pending.set(key, deferred);

    const payload = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    yield* options.transport.send(payload).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          pending.delete(key);
        }),
      ),
    );

    return yield* Deferred.await(deferred).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          pending.delete(key);
        }),
      ),
    );
  });

  const notify = Effect.fn("AcpClient.notify")(function* (method: string, params?: unknown) {
    if (closed) {
      return yield* new AcpError({ message: "ACP connection is closed" });
    }
    const payload = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    };
    yield* options.transport.send(payload);
  });

  const dispatchServerRequest = (id: unknown, method: string, params: unknown) =>
    options.onRequest(method, params).pipe(
      Effect.matchEffect({
        onSuccess: (result) =>
          closed
            ? Effect.void
            : Effect.ignore(
                options.transport.send({
                  jsonrpc: "2.0",
                  id,
                  result: result === undefined ? {} : result,
                }),
              ),
        onFailure: (err) =>
          closed
            ? Effect.void
            : Effect.ignore(
                options.transport.send({
                  jsonrpc: "2.0",
                  id,
                  error: {
                    code: err.code ?? -32603,
                    message: err.message,
                  },
                }),
              ),
      }),
    );

  const handleMessage = Effect.fnUntraced(function* (raw: unknown) {
    if (!Predicate.isObject(raw)) return;

    const hasId = "id" in raw && raw.id !== undefined && raw.id !== null;
    const method = "method" in raw && Predicate.isString(raw.method) ? raw.method : undefined;

    // Response to one of our outgoing requests.
    if (hasId && method === undefined) {
      const key = String(raw.id);
      const deferred = pending.get(key);
      if (!deferred) return;
      pending.delete(key);

      if ("error" in raw && Predicate.isObject(raw.error)) {
        const message = Predicate.isString(raw.error.message) ? raw.error.message : JSON.stringify(raw.error);
        const code = Predicate.isNumber(raw.error.code) ? raw.error.code : undefined;
        yield* Deferred.fail(
          deferred,
          new AcpError({
            message,
            ...(code !== undefined ? { code } : {}),
          }),
        );
      } else {
        yield* Deferred.succeed(deferred, "result" in raw ? raw.result : undefined);
      }
      return;
    }

    // Server-initiated request: fork so permission prompts don't stall the reader loop.
    if (hasId && method !== undefined) {
      const id = raw.id;
      const params = "params" in raw ? raw.params : undefined;
      yield* Effect.forkScoped(dispatchServerRequest(id, method, params));
      return;
    }

    // Notification: run sequentially in the reader loop to preserve event order.
    if (method !== undefined) {
      const params = "params" in raw ? raw.params : undefined;
      yield* options.onNotification(method, params);
    }
  });

  yield* options.transport.incoming.pipe(
    Stream.runForEach(handleMessage),
    Effect.matchEffect({
      onSuccess: () =>
        closed
          ? Effect.void
          : Effect.gen(function* () {
              closed = true;
              const err = new AcpError({ message: withStderr("ACP stream closed unexpectedly", options.transport) });
              yield* closeTransport;
              yield* options.onClosed(err);
              yield* failPending(err);
            }),
      onFailure: (err) =>
        closed
          ? Effect.void
          : Effect.gen(function* () {
              closed = true;
              const finalErr = new AcpError({
                message: withStderr(err.message, options.transport),
                ...(err.code !== undefined ? { code: err.code } : {}),
              });
              yield* closeTransport;
              yield* options.onClosed(finalErr);
              yield* failPending(finalErr);
            }),
    }),
    Effect.forkScoped,
  );

  yield* Effect.addFinalizer(() => close);

  return { request, notify, close };
});
