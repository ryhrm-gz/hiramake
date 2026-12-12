import { Database } from "bun:sqlite"
import { Context, DateTime, Effect, Layer, PubSub, Schema, Semaphore, Stream } from "effect"
import { AppEvent, type StoredEvent } from "@ade/protocol"

/**
 * Append-only event log in SQLite + a PubSub for live subscribers.
 * Every event reaches clients through here, in seq order.
 */
export class EventStore extends Context.Service<EventStore, {
  append(event: AppEvent): Effect.Effect<StoredEvent>
  since(afterSeq: number, threadId?: string): Effect.Effect<ReadonlyArray<StoredEvent>>
  /** Backlog after `afterSeq`, then live events, with no gap and no duplicates. */
  stream(afterSeq: number, threadId?: string): Stream.Stream<StoredEvent>
}>()("ade/server/EventStore") {
  static readonly layer = (filename: string) =>
    Layer.effect(
      EventStore,
      Effect.gen(function*() {
        const db = yield* Effect.acquireRelease(
          Effect.sync(() => open(filename)),
          (db) => Effect.sync(() => db.close()),
        )
        const pubsub = yield* Effect.acquireRelease(PubSub.unbounded<StoredEvent>(), PubSub.shutdown)
        // insert + publish must not interleave, or subscribers could see seq out of order
        const lock = yield* Semaphore.make(1)

        const insert = db.query<{ seq: number }, [string, string, string, string]>(
          "INSERT INTO events (thread_id, type, at, payload) VALUES (?, ?, ?, ?) RETURNING seq",
        )
        const selectAll = db.query<Row, [number]>(
          "SELECT seq, at, payload FROM events WHERE seq > ? ORDER BY seq",
        )
        const selectThread = db.query<Row, [number, string]>(
          "SELECT seq, at, payload FROM events WHERE seq > ? AND thread_id = ? ORDER BY seq",
        )
        const encode = Schema.encodeSync(AppEvent)
        const decode = Schema.decodeUnknownSync(AppEvent)

        const append = Effect.fn("EventStore.append")(function*(event: AppEvent) {
          const at = DateTime.formatIso(yield* DateTime.now)
          const row = insert.get(event.threadId, event._tag, at, JSON.stringify(encode(event)))!
          const stored: StoredEvent = { seq: row.seq, at, event }
          yield* PubSub.publish(pubsub, stored)
          return stored
        }, Semaphore.withPermits(lock, 1))

        const since = (afterSeq: number, threadId?: string) =>
          Effect.sync(() =>
            (threadId === undefined ? selectAll.all(afterSeq) : selectThread.all(afterSeq, threadId)).map(
              (r): StoredEvent => ({ seq: r.seq, at: r.at, event: decode(JSON.parse(r.payload)) }),
            )
          )

        const stream = (afterSeq: number, threadId?: string) =>
          Stream.unwrap(
            Effect.gen(function*() {
              // Subscribe first, then read the backlog: anything appended in between
              // shows up in both, and the seq filter drops the duplicate.
              const subscription = yield* PubSub.subscribe(pubsub)
              const backlog = yield* since(afterSeq, threadId)
              const last = backlog.at(-1)?.seq ?? afterSeq
              const live = Stream.fromSubscription(subscription).pipe(
                Stream.filter((e) => e.seq > last && (threadId === undefined || e.event.threadId === threadId)),
              )
              return Stream.concat(Stream.fromIterable(backlog), live)
            }),
          )

        return EventStore.of({ append, since, stream })
      }),
    )
}

interface Row {
  seq: number
  at: string
  payload: string
}

function open(filename: string): Database {
  const db = new Database(filename, { create: true })
  db.run("PRAGMA journal_mode = WAL")
  db.run(`CREATE TABLE IF NOT EXISTS events (
    seq       INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL,
    type      TEXT NOT NULL,
    at        TEXT NOT NULL,
    payload   TEXT NOT NULL
  )`)
  db.run("CREATE INDEX IF NOT EXISTS events_thread ON events (thread_id, seq)")
  return db
}
