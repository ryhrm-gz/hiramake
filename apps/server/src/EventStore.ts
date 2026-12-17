import { Database } from "bun:sqlite"
import { Context, DateTime, Effect, Layer, PubSub, Schema, Semaphore, Stream } from "effect"
import {
  AppEvent,
  applySettingsUpdate,
  defaultSettings,
  type EffortLevel,
  type EventMessage,
  type GitAction,
  normalizeCwd,
  type PermissionMode,
  type ProviderKind,
  type Settings,
  type StoredEvent,
} from "@ade/protocol"

export interface ThreadRecord {
  readonly threadId: string
  readonly provider: ProviderKind
  readonly cwd: string
  readonly model: string | undefined
  readonly effort: EffortLevel | undefined
  readonly permissionMode: PermissionMode | undefined
  readonly permissionModeSeq: number
  /** The git action the thread was started for. */
  readonly gitAction: GitAction | undefined
  readonly providerSessionId: string | undefined
  readonly activeTurnId: string | undefined
  readonly stopped: boolean
}

export interface WorktreeRecord {
  readonly path: string
  readonly projectCwd: string
  readonly branch: string
  readonly removed: boolean
}

export interface ProjectRecord {
  readonly cwd: string
  readonly addedSeq: number
  readonly addedAt: string
}

const lifecycleTypes =
  "('ThreadStarted', 'SessionReady', 'TurnStarted', 'TurnCompleted', 'ThreadResumed', 'ThreadStopped', 'PermissionModeChanged', 'ModelChanged', 'EffortChanged', 'ThreadDeleted')"
/** What a client needs to list projects, worktrees and threads, without what was said and done in a thread. */
const outlineTypes =
  "('ProjectAdded', 'ProjectRemoved', 'WorktreeCreated', 'WorktreeBranchRenamed', 'WorktreeRemoved', 'SettingsUpdated', 'ThreadStarted', 'SessionReady', 'TurnStarted', 'TurnCompleted', 'ThreadResumed', 'ThreadStopped', 'PermissionModeChanged', 'ModelChanged', 'EffortChanged', 'ThreadDeleted', 'ApprovalRequested', 'ApprovalResolved')"
const projectLifecycleTypes = "('ProjectAdded', 'ProjectRemoved', 'ThreadStarted', 'WorktreeCreated')"

/**
 * Append-only event log in SQLite + a PubSub for live subscribers.
 * Every event reaches clients through here, in seq order. A row that can't be read, such as one written before
 * its event changed, is left out with a warning: the rest of the log is still good.
 */
export class EventStore extends Context.Service<EventStore, {
  /**
   * A completed message or thought also takes the place of the deltas it was streamed in, and a ThreadDeleted
   * that of everything in its thread: it alone stays, so clients that reconnect drop the thread too.
   */
  append(event: AppEvent): Effect.Effect<StoredEvent>
  since(afterSeq: number, threadId?: string): Effect.Effect<ReadonlyArray<StoredEvent>>
  /**
   * Backlog after `afterSeq`, then `CaughtUp`, then live events, with no gap and no duplicates. The backlog is
   * the thread's, or the outline of everything; the live events are all of the thread's, or all there are.
   */
  stream(afterSeq: number, threadId?: string): Stream.Stream<EventMessage>
  /** Only events appended after the stream starts; no backlog. */
  readonly live: Stream.Stream<StoredEvent>
  threadRecord(threadId: string): Effect.Effect<ThreadRecord | undefined>
  openThreads(): Effect.Effect<ReadonlyArray<ThreadRecord>>
  /** Every thread that hasn't been deleted, stopped ones included. */
  threadRecords(): Effect.Effect<ReadonlyArray<ThreadRecord>>
  /** The files sent with one thread's messages, or with every thread's. */
  attachmentIds(threadId?: string): Effect.Effect<ReadonlySet<string>>
  projects(): Effect.Effect<ReadonlyArray<ProjectRecord>>
  /** Every worktree ever created, removed ones included. */
  worktrees(): Effect.Effect<ReadonlyArray<WorktreeRecord>>
  /** Current settings; `worktreeRoot: null` means the server default. */
  settings(): Effect.Effect<Settings>
  /** Current settings together with the last seq that updated each provider's permissionMode. */
  settingsState(): Effect.Effect<{
    readonly settings: Settings
    readonly agentPermissionModeSeq: Record<ProviderKind, number>
  }>
}>()("ade/server/EventStore") {
  static readonly layer = (filename: string) =>
    Layer.effect(
      EventStore,
      Effect.gen(function*() {
        const db = yield* Effect.acquireRelease(
          Effect.sync(() => open(filename)),
          (db) => Effect.sync(() => db.close()),
        )
        // Not worth failing to start over, such as when the disk is too full for the copy it makes.
        yield* Effect.try(() => compact(db)).pipe(
          Effect.catch((err) => Effect.logWarning(`Could not compact ${filename}: ${String(err.cause)}`)),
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
        const selectLastSeq = db.query<{ seq: number }, []>("SELECT COALESCE(MAX(seq), 0) AS seq FROM events")
        const selectThread = db.query<Row, [number, string]>(
          "SELECT seq, at, payload FROM events WHERE seq > ? AND thread_id = ? ORDER BY seq",
        )
        // Nobody waits for an approval any more once its turn or its session has ended.
        const selectOutline = db.query<Row, [number]>(
          `WITH settled AS (
            SELECT thread_id, MAX(seq) AS seq FROM events WHERE type IN ('TurnCompleted', 'ThreadStopped') GROUP BY thread_id
          )
          SELECT e.seq, e.at, e.payload FROM events e LEFT JOIN settled s ON s.thread_id = e.thread_id
          WHERE e.seq > ? AND e.type IN ${outlineTypes}
            AND (e.type NOT IN ('ApprovalRequested', 'ApprovalResolved') OR e.seq > COALESCE(s.seq, 0))
          ORDER BY e.seq`,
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
        const selectSettings = db.query<Row, []>(
          "SELECT seq, at, payload FROM events WHERE type = 'SettingsUpdated' ORDER BY seq",
        )
        const selectWorktrees = db.query<Row, []>(
          "SELECT seq, at, payload FROM events WHERE type IN ('WorktreeCreated', 'WorktreeBranchRenamed', 'WorktreeRemoved') ORDER BY seq",
        )
        const selectTurns = db.query<Row, []>(
          "SELECT seq, at, payload FROM events WHERE type = 'TurnStarted' ORDER BY seq",
        )
        const selectThreadTurns = db.query<Row, [string]>(
          "SELECT seq, at, payload FROM events WHERE type = 'TurnStarted' AND thread_id = ? ORDER BY seq",
        )
        const deleteThreadEvents = db.query<unknown, [string]>(
          "DELETE FROM events WHERE thread_id = ?",
        )
        // Only deltas of what is still streaming are in the log, so going by type finds them at once.
        const deleteDeltas = db.query<unknown, [string, string, string, string | null]>(
          `DELETE FROM events INDEXED BY events_type WHERE type = ? AND thread_id = ?
            AND payload ->> '$.turnId' = ? AND payload ->> '$.parentToolUseId' IS ?`,
        )
        const encode = Schema.encodeSync(AppEvent)
        const decode = Schema.decodeUnknownSync(AppEvent)

        const write = db.transaction((event: AppEvent, at: string): number => {
          const threadId = "threadId" in event ? event.threadId : ""
          if (event._tag === "MessageCompleted" || event._tag === "ThinkingCompleted") {
            const deltas = event._tag === "MessageCompleted" ? "MessageDelta" : "ThinkingDelta"
            deleteDeltas.run(deltas, threadId, event.turnId, event.parentToolUseId ?? null)
          }
          if (event._tag === "ThreadDeleted") deleteThreadEvents.run(threadId)
          return insert.get(threadId, event._tag, at, JSON.stringify(encode(event)))!.seq
        })

        const append = Effect.fn("EventStore.append")(function*(event: AppEvent) {
          const at = DateTime.formatIso(yield* DateTime.now)
          const stored: StoredEvent = { seq: write(event, at), at, event }
          yield* PubSub.publish(pubsub, stored)
          return stored
        }, Semaphore.withPermits(lock, 1))

        const reportedRows = new Set<number>()
        const load = Effect.fnUntraced(function*(read: () => ReadonlyArray<Row>) {
          const events: Array<StoredEvent> = []
          const unreadable: Array<number> = []
          for (const { seq, at, payload } of read()) {
            try {
              events.push({ seq, at, event: decode(JSON.parse(payload)) })
            } catch {
              if (!reportedRows.has(seq)) unreadable.push(seq)
            }
          }
          if (unreadable.length > 0) {
            unreadable.forEach((seq) => reportedRows.add(seq))
            yield* Effect.logWarning(`Left out events that can't be read from ${filename}: seq ${unreadable.join(", ")}`)
          }
          return events
        })

        const since = (afterSeq: number, threadId?: string) =>
          load(() => threadId === undefined ? selectAll.all(afterSeq) : selectThread.all(afterSeq, threadId))

        const stream = (afterSeq: number, threadId?: string) =>
          Stream.unwrap(
            Effect.gen(function*() {
              // Subscribe first, then read the backlog: anything appended in between
              // shows up in both, and the seq filter drops the duplicate.
              const subscription = yield* PubSub.subscribe(pubsub)
              // Both in one step, so no event is appended in between.
              const { rows, last } = yield* Effect.sync(() => ({
                rows: threadId === undefined ? selectOutline.all(afterSeq) : selectThread.all(afterSeq, threadId),
                last: Math.max(afterSeq, selectLastSeq.get()!.seq),
              }))
              const backlog = yield* load(() => rows)
              const live = Stream.fromSubscription(subscription).pipe(
                Stream.filter((e) =>
                  e.seq > last &&
                  (threadId === undefined || ("threadId" in e.event && e.event.threadId === threadId))
                ),
              )
              return Stream.concat(
                Stream.fromIterable<EventMessage>([...backlog, { _tag: "CaughtUp" }]),
                live,
              )
            }),
          )

        const live = Stream.unwrap(Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription))

        const threadRecord = (threadId: string) =>
          Effect.map(load(() => selectThreadLifecycle.all(threadId)), (events) => foldThreadRecords(events).get(threadId))

        const threadRecords = () =>
          Effect.map(load(() => selectAllLifecycle.all()), (events) => Array.from(foldThreadRecords(events).values()))

        const openThreads = () => Effect.map(threadRecords(), (records) => records.filter((r) => !r.stopped))

        const attachmentIds = (threadId?: string) =>
          Effect.map(
            load(() => threadId === undefined ? selectTurns.all() : selectThreadTurns.all(threadId)),
            (turns): ReadonlySet<string> =>
              new Set(turns.flatMap(({ event }) =>
                event._tag === "TurnStarted" ? (event.attachments ?? []).map(({ id }) => id) : []
              )),
          )

        const projects = () =>
          Effect.map(load(() => selectAllProjects.all()), (events) => Array.from(foldProjectRecords(events).values()))

        const settingsState = () =>
          Effect.map(load(() => selectSettings.all()), (events) => {
            let current = defaultSettings
            const agentPermissionModeSeq: Record<ProviderKind, number> = {
              claude: 0,
              antigravity: 0,
            }
            for (const { seq, event } of events) {
              if (event._tag !== "SettingsUpdated") continue
              current = applySettingsUpdate(current, event)
              if (event.agents?.claude?.permissionMode !== undefined) agentPermissionModeSeq.claude = seq
              if (event.agents?.antigravity?.permissionMode !== undefined) agentPermissionModeSeq.antigravity = seq
            }
            return { settings: current, agentPermissionModeSeq }
          })

        const settings = () => Effect.map(settingsState(), (s) => s.settings)

        const worktrees = () =>
          Effect.map(load(() => selectWorktrees.all()), (events) => {
            const records = new Map<string, WorktreeRecord>()
            for (const { event } of events) {
              if (event._tag === "WorktreeCreated") {
                const path = normalizeCwd(event.path)
                records.set(path, { path, projectCwd: normalizeCwd(event.projectCwd), branch: event.branch, removed: false })
              } else if (event._tag === "WorktreeBranchRenamed") {
                const prev = records.get(normalizeCwd(event.path))
                if (prev) records.set(prev.path, { ...prev, branch: event.branch })
              } else if (event._tag === "WorktreeRemoved") {
                const prev = records.get(normalizeCwd(event.path))
                if (prev) records.set(prev.path, { ...prev, removed: true })
              }
            }
            return Array.from(records.values())
          })

        return EventStore.of({
          append,
          since,
          stream,
          live,
          threadRecord,
          openThreads,
          threadRecords,
          attachmentIds,
          projects,
          worktrees,
          settings,
          settingsState,
        })
      }),
    )
}

interface Row {
  seq: number
  at: string
  payload: string
}

function foldThreadRecords(events: ReadonlyArray<StoredEvent>): Map<string, ThreadRecord> {
  const records = new Map<string, ThreadRecord>()
  for (const { seq, event } of events) {
    switch (event._tag) {
      case "ThreadStarted":
        records.set(event.threadId, {
          threadId: event.threadId,
          provider: event.provider,
          cwd: event.cwd,
          model: event.model,
          effort: event.effort,
          permissionMode: event.permissionMode,
          permissionModeSeq: seq,
          gitAction: event.gitAction,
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
            effort: event.effort ?? prev.effort,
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
          records.set(event.threadId, { ...prev, permissionMode: event.permissionMode, permissionModeSeq: seq })
        }
        break
      }
      case "ModelChanged": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, model: event.model })
        }
        break
      }
      case "EffortChanged": {
        const prev = records.get(event.threadId)
        if (prev) {
          records.set(event.threadId, { ...prev, effort: event.effort })
        }
        break
      }
      case "ThreadDeleted": {
        records.delete(event.threadId)
        break
      }
    }
  }
  return records
}

function foldProjectRecords(events: ReadonlyArray<StoredEvent>): Map<string, ProjectRecord> {
  const projects = new Map<string, ProjectRecord>()
  // A thread started in a worktree belongs to that worktree's project, not to a project of its own.
  const worktreePaths = new Set<string>()
  for (const { seq, at, event } of events) {
    switch (event._tag) {
      case "ProjectAdded": {
        const cwd = normalizeCwd(event.cwd)
        if (cwd !== "" && !projects.has(cwd)) {
          projects.set(cwd, { cwd, addedSeq: seq, addedAt: at })
        }
        break
      }
      case "ProjectRemoved": {
        projects.delete(normalizeCwd(event.cwd))
        break
      }
      case "WorktreeCreated": {
        worktreePaths.add(normalizeCwd(event.path))
        break
      }
      case "ThreadStarted": {
        const cwd = normalizeCwd(event.cwd)
        if (cwd !== "" && !projects.has(cwd) && !worktreePaths.has(cwd)) {
          projects.set(cwd, { cwd, addedSeq: seq, addedAt: at })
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
  db.run("CREATE INDEX IF NOT EXISTS events_type ON events (type, seq)")
  return db
}

/** Less free space than this in the file is left for new events to fill. */
const COMPACT_FROM_BYTES = 16 * 1024 * 1024

/**
 * Gives the space of deleted events back to the disk, once it is a quarter of the file. SQLite keeps it in the file
 * otherwise. This writes the whole file anew, so it is for startup, before anyone waits for an answer.
 */
function compact(db: Database): void {
  const pragma = (name: string) => Object.values(db.query<Record<string, number>, []>(`PRAGMA ${name}`).get()!)[0]!
  const free = pragma("freelist_count")
  if (free * pragma("page_size") < COMPACT_FROM_BYTES || free < pragma("page_count") / 4) return
  db.run("VACUUM")
  db.run("PRAGMA wal_checkpoint(TRUNCATE)")
}
