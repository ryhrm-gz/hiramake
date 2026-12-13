import { Database } from "bun:sqlite"
import { Context, DateTime, Effect, Layer, PubSub, Schema, Semaphore, Stream } from "effect"
import { AppEvent, normalizeCwd, type PermissionMode, type ProviderKind, type StoredEvent } from "@ade/protocol"

export interface ThreadRecord {
  readonly threadId: string
  readonly provider: ProviderKind
  readonly cwd: string
  readonly model: string | undefined
  readonly permissionMode: PermissionMode | undefined
  readonly providerSessionId: string | undefined
  readonly activeTurnId: string | undefined
  readonly stopped: boolean
}

export interface ProjectRecord {
  readonly cwd: string
  readonly addedSeq: number
  readonly addedAt: string
}

const lifecycleTypes =
  "('ThreadStarted', 'SessionReady', 'TurnStarted', 'TurnCompleted', 'ThreadResumed', 'ThreadStopped', 'PermissionModeChanged')"
const projectLifecycleTypes = "('ProjectAdded', 'ProjectRemoved', 'ThreadStarted')"

/**
 * Append-only event log in SQLite + a PubSub for live subscribers.
 * Every event reaches clients through here, in seq order.
 */
export class EventStore extends Context.Service<EventStore, {
  append(event: AppEvent): Effect.Effect<StoredEvent>
  since(afterSeq: number, threadId?: string): Effect.Effect<ReadonlyArray<StoredEvent>>
  /** Backlog after `afterSeq`, then live events, with no gap and no duplicates. */
  stream(afterSeq: number, threadId?: string): Stream.Stream<StoredEvent>
  /** Only events appended after the stream starts; no backlog. */
  readonly live: Stream.Stream<StoredEvent>
  threadRecord(threadId: string): Effect.Effect<ThreadRecord | undefined>
  openThreads(): Effect.Effect<ReadonlyArray<ThreadRecord>>
  projects(): Effect.Effect<ReadonlyArray<ProjectRecord>>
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
        const selectThreadLifecycle = db.query<Row, [string]>(
          `SELECT seq, at, payload FROM events WHERE thread_id = ? AND type IN ${lifecycleTypes} ORDER BY seq`,
        )
        const selectAllLifecycle = db.query<Row, []>(
          `SELECT seq, at, payload FROM events WHERE type IN ${lifecycleTypes} ORDER BY seq`,
        )
        const selectAllProjects = db.query<Row, []>(
          `SELECT seq, at, payload FROM events WHERE type IN ${projectLifecycleTypes} ORDER BY seq`,
        )
        const encode = Schema.encodeSync(AppEvent)
        const decode = Schema.decodeUnknownSync(AppEvent)

        const append = Effect.fn("EventStore.append")(function*(event: AppEvent) {
          const at = DateTime.formatIso(yield* DateTime.now)
          const eventThreadId = "threadId" in event ? event.threadId : ""
          const row = insert.get(eventThreadId, event._tag, at, JSON.stringify(encode(event)))!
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
                Stream.filter((e) =>
                  e.seq > last &&
                  (threadId === undefined || ("threadId" in e.event && e.event.threadId === threadId))
                ),
              )
              return Stream.concat(Stream.fromIterable(backlog), live)
            }),
          )

        const live = Stream.unwrap(Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription))

        const threadRecord = (threadId: string) =>
          Effect.sync(() => foldThreadRecords(selectThreadLifecycle.all(threadId), decode).get(threadId))

        const openThreads = () =>
          Effect.sync(() =>
            Array.from(foldThreadRecords(selectAllLifecycle.all(), decode).values()).filter((r) => !r.stopped)
          )

        const projects = () =>
          Effect.sync(() => Array.from(foldProjectRecords(selectAllProjects.all(), decode).values()))

        return EventStore.of({ append, since, stream, live, threadRecord, openThreads, projects })
      }),
    )
}

interface Row {
  seq: number
  at: string
  payload: string
}

function foldThreadRecords(
  rows: ReadonlyArray<Row>,
  decode: (u: unknown) => AppEvent,
): Map<string, ThreadRecord> {
  const records = new Map<string, ThreadRecord>()
  for (const row of rows) {
    const event = decode(JSON.parse(row.payload))
    switch (event._tag) {
      case "ThreadStarted":
        records.set(event.threadId, {
          threadId: event.threadId,
          provider: event.provider,
          cwd: event.cwd,
          model: event.model,
          permissionMode: event.permissionMode,
          providerSessionId: undefined,
          activeTurnId: undefined,
          stopped: false,
        })
        break
      case "SessionReady": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, {
            ...prev,
            providerSessionId: event.providerSessionId,
            model: event.model,
            permissionMode: event.permissionMode ?? prev.permissionMode,
          })
        }
        break
      }
      case "TurnStarted": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, activeTurnId: event.turnId })
        }
        break
      }
      case "TurnCompleted": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, activeTurnId: undefined })
        }
        break
      }
      case "ThreadResumed": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, stopped: false, activeTurnId: undefined })
        }
        break
      }
      case "ThreadStopped": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, stopped: true, activeTurnId: undefined })
        }
        break
      }
      case "PermissionModeChanged": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, permissionMode: event.permissionMode })
        }
        break
      }
    }
  }
  return records
}

function foldProjectRecords(
  rows: ReadonlyArray<Row>,
  decode: (u: unknown) => AppEvent,
): Map<string, ProjectRecord> {
  const projects = new Map<string, ProjectRecord>()
  for (const row of rows) {
    const event = decode(JSON.parse(row.payload))
    switch (event._tag) {
      case "ProjectAdded": {
        const cwd = normalizeCwd(event.cwd)
        if (cwd !== "" && !projects.has(cwd)) {
          projects.set(cwd, { cwd, addedSeq: row.seq, addedAt: row.at })
        }
        break
      }
      case "ProjectRemoved": {
        projects.delete(normalizeCwd(event.cwd))
        break
      }
      case "ThreadStarted": {
        const cwd = normalizeCwd(event.cwd)
        if (cwd !== "" && !projects.has(cwd)) {
          projects.set(cwd, { cwd, addedSeq: row.seq, addedAt: row.at })
        }
        break
      }
    }
  }
  return projects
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
