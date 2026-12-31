import { Context, DateTime, Effect, Layer, PubSub, Schema, Semaphore, Stream, Struct } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import {
  AgentPermissionModeSeq,
  AppEvent,
  ContextUsage,
  applyStoredEvent,
  emptyWorkspace,
  type EventMessage,
  fromSnapshot,
  PendingApproval,
  type ProjectMemoVersion,
  ProjectState,
  type ProjectThreadUsage,
  RepositoryCommands,
  RepositoryState,
  QueuedMessage,
  Settings,
  type StoredEvent,
  ThreadProject,
  ThreadState,
  ToolOutput,
  ToolOutputNotFound,
  toSnapshot,
  UsageStop,
  type WorkspaceState,
  WorktreeSetupState,
  WorktreeState,
} from "@hiramake/protocol";
import { cutOutput, MAX_KEPT_CHARS, MAX_PREVIEW_CHARS } from "./ToolOutput";

/**
 * The event log and what it adds up to, in SQLite, and a PubSub for live subscribers. Every event reaches clients
 * through here, in seq order.
 *
 * The repositories, worktrees, projects, threads and settings have tables of their own, which are the truth about them:
 * each is saved with the event that changed it, and none is ever worked out from the log again. The log is there for what
 * was said and done in a thread, and for what the memos of the projects say.
 */
export class EventStore extends Context.Service<
  EventStore,
  {
    /**
     * Gives the seq of the event. A completed message or thought also takes the place of the deltas it was streamed
     * in, a ThreadRewound that of its turn's first message and all after it in the thread, and a ThreadDeleted that of
     * everything in its thread. A ProjectDeleted takes the project's memos along. An event of a thread or project that is
     * already gone, such as the last words of an agent being stopped, is left out.
     *
     * A long tool output is put aside for `toolOutput`, and only a preview of it goes into the log and to clients.
     */
    append(event: AppEvent): Effect.Effect<number>;
    /** Appends the events that `decide` finds called for in the workspace, which nothing else changes meanwhile. */
    appendFrom(decide: (workspace: WorkspaceState) => ReadonlyArray<AppEvent>): Effect.Effect<void>;
    /** The repositories, worktrees, projects, threads and settings as they are now. */
    readonly workspace: Effect.Effect<WorkspaceState>;
    /** The workspace, then every event from there on, with no gap and no duplicates. */
    readonly stream: Stream.Stream<EventMessage>;
    /** What is in the log about a thread after `afterSeq`, oldest first. */
    threadEvents(threadId: string, afterSeq: number): Effect.Effect<ReadonlyArray<StoredEvent>>;
    /** The last thing the thread's own agent said, if it has said any. */
    lastReply(threadId: string): Effect.Effect<LastReply | undefined>;
    /** `threadEvents`, then the thread's events as they happen, with no gap and no duplicates. */
    threadStream(threadId: string, afterSeq: number): Stream.Stream<StoredEvent>;
    /** Every version of a project's memo, the newest first. Empty without such a memo. */
    memoVersions(memoId: string): Effect.Effect<ReadonlyArray<ProjectMemoVersion>>;
    /** When the turns of the threads started and ended, in the order that they did. */
    turnEvents(threadIds: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<StoredTurnEvent>>;
    /** What the turns of each of the threads took. A thread without any is left out. */
    turnUsage(threadIds: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<ProjectThreadUsage>>;
    /** An output that its ToolCompleted, the event `seq`, has only a preview of. */
    toolOutput(seq: number): Effect.Effect<ToolOutput, ToolOutputNotFound>;
    /** Only events appended after the stream starts; no backlog. */
    readonly live: Stream.Stream<StoredEvent>;
  }
>()("hiramake/server/EventStore") {
  /** Needs the tables of `Database`. */
  static readonly layer = Layer.effect(
    EventStore,
    Effect.suspend(() => make),
  ).pipe(Layer.orDie);
}

/** The start or the end of a turn. */
export type StoredTurnEvent = StoredEvent & {
  readonly event: Extract<AppEvent, { readonly _tag: "TurnStarted" | "TurnCompleted" }>;
};

const isTurnEvent = (stored: StoredEvent): stored is StoredTurnEvent =>
  stored.event._tag === "TurnStarted" || stored.event._tag === "TurnCompleted";

export interface LastReply {
  readonly seq: number;
  readonly at: string;
  readonly text: string;
}

interface EventRow {
  readonly seq: number;
  readonly at: string;
  readonly payload: string;
}

const EventJson = Schema.fromJsonString(AppEvent);

const RepositoryRow = Schema.Struct({
  ...RepositoryState.fields,
  commands: Schema.fromJsonString(RepositoryCommands),
  removed: Schema.BooleanFromBit,
});
const WorktreeRow = Schema.Struct({
  ...WorktreeState.fields,
  setup: Schema.NullOr(Schema.fromJsonString(WorktreeSetupState)),
  removed: Schema.BooleanFromBit,
});

const ProjectRow = Schema.Struct({
  ...ProjectState.fields,
  repositoryIds: Schema.fromJsonString(ProjectState.fields.repositoryIds),
  settings: Schema.fromJsonString(ProjectState.fields.settings),
  usageResume: Schema.NullOr(Schema.BooleanFromBit),
  threads: Schema.fromJsonString(ProjectState.fields.threads),
  timers: Schema.fromJsonString(ProjectState.fields.timers),
  actions: Schema.fromJsonString(ProjectState.fields.actions),
  notifiedApprovals: Schema.fromJsonString(ProjectState.fields.notifiedApprovals),
  memos: Schema.fromJsonString(ProjectState.fields.memos),
  patrol: Schema.fromJsonString(ProjectState.fields.patrol),
});

/** `status` has no column: a thread runs while it has an active turn. */
const ThreadRow = Schema.Struct({
  ...Struct.omit(ThreadState.fields, ["status"]),
  stopped: Schema.BooleanFromBit,
  unread: Schema.BooleanFromBit,
  failed: Schema.BooleanFromBit,
  queuedMessages: Schema.fromJsonString(Schema.Array(QueuedMessage)),
  pendingApprovals: Schema.fromJsonString(Schema.Array(PendingApproval)),
  delegates: Schema.fromJsonString(Schema.Array(Schema.String)),
  context: Schema.NullOr(Schema.fromJsonString(ContextUsage)),
  usageStop: Schema.NullOr(Schema.fromJsonString(UsageStop)),
  project: Schema.NullOr(Schema.fromJsonString(ThreadProject)),
});

const SettingsRow = Schema.Struct({
  settings: Schema.fromJsonString(Settings),
  agentPermissionModeSeq: Schema.fromJsonString(AgentPermissionModeSeq),
});

const ToolOutputJson = Schema.fromJsonString(ToolOutput);
const encodeToolOutput = Schema.encodeSync(ToolOutputJson);
const decodeToolOutput = Schema.decodeUnknownEffect(ToolOutputJson);

const encodeEvent = Schema.encodeSync(EventJson);
const decodeEvent = Schema.decodeUnknownEffect(EventJson);
const encodeRepository = Schema.encodeSync(RepositoryRow);
const encodeWorktree = Schema.encodeSync(WorktreeRow);
const encodeProject = Schema.encodeSync(ProjectRow);
const encodeThread = Schema.encodeSync(ThreadRow);
const encodeSettings = Schema.encodeSync(SettingsRow);

/** Less free space than this in the file is left for new events to fill. */
const KEPT_FREE_BYTES = 16 * 1024 * 1024;
/** How much is given back to the disk at a time, so that nothing waits long for the database. */
const RECLAIMED_PAGES = 2000;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pubsub = yield* Effect.acquireRelease(PubSub.unbounded<StoredEvent>(), PubSub.shutdown);
  // An event is saved, taken into `workspace` and published before the next one is, or subscribers could see them
  // out of order.
  const lock = yield* Semaphore.make(1);

  let workspace = yield* loadWorkspace;

  const upsert = (table: string, key: string, row: Record<string, unknown>) =>
    sql`INSERT INTO ${sql(table)} ${sql.insert(row)}
      ON CONFLICT (${sql(key)}) DO UPDATE SET ${sql.update(row, [key])}`;
  const saveRepository = (repository: RepositoryState) =>
    upsert("repositories", "repositoryId", encodeRepository(repository));
  const saveWorktree = (worktree: WorktreeState) => upsert("worktrees", "worktreeId", encodeWorktree(worktree));
  const saveProject = (project: ProjectState) => upsert("projects", "projectId", encodeProject(project));
  const saveThread = ({ status: _, ...thread }: ThreadState) => upsert("threads", "threadId", encodeThread(thread));
  const saveSettings = (settings: typeof SettingsRow.Type) =>
    upsert("settings", "id", { id: 1, ...encodeSettings(settings) });

  /** Saves what is different in `next`. */
  const saveChanges = Effect.fnUntraced(function* (next: WorkspaceState) {
    yield* Effect.forEach(changes(workspace.repositories, next.repositories).saved, saveRepository, { discard: true });
    yield* Effect.forEach(changes(workspace.worktrees, next.worktrees).saved, saveWorktree, { discard: true });
    const projects = changes(workspace.projects, next.projects);
    yield* Effect.forEach(projects.saved, saveProject, { discard: true });
    yield* Effect.forEach(projects.deleted, (id) => sql`DELETE FROM projects WHERE project_id = ${id}`, {
      discard: true,
    });
    const threads = changes(workspace.threads, next.threads);
    yield* Effect.forEach(threads.saved, saveThread, { discard: true });
    // Its events go with it.
    yield* Effect.forEach(threads.deleted, (id) => sql`DELETE FROM threads WHERE thread_id = ${id}`, { discard: true });
    if (next.settings !== workspace.settings) yield* saveSettings(next);
  });

  /**
   * Deletes what the event takes the place of. Only deltas of what is still streaming and one `ContextUpdated` for each
   * thread are in the log, so going by type finds them at once. The outputs kept for deleted events go with them.
   */
  const deleteSuperseded = (event: typeof AppEvent.Type) => {
    if (event._tag === "ContextUpdated") {
      return sql`DELETE FROM events INDEXED BY events_type WHERE type = ${event._tag} AND thread_id = ${event.threadId}`;
    }
    if (event._tag === "ThreadRewound") {
      return sql`DELETE FROM events WHERE thread_id = ${event.threadId} AND seq >= (
        SELECT seq FROM events WHERE thread_id = ${event.threadId} AND type = 'TurnStarted'
          AND payload ->> '$.turnId' = ${event.turnId})`;
    }
    if (event._tag === "ProjectDeleted") {
      return sql`DELETE FROM events INDEXED BY events_type WHERE type = 'ProjectMemoSaved'
        AND payload ->> '$.projectId' = ${event.projectId}`;
    }
    if (event._tag !== "MessageCompleted" && event._tag !== "ThinkingCompleted") return Effect.void;
    const deltas = event._tag === "MessageCompleted" ? "MessageDelta" : "ThinkingDelta";
    return sql`DELETE FROM events INDEXED BY events_type WHERE type = ${deltas} AND thread_id = ${event.threadId}
      AND payload ->> '$.turnId' = ${event.turnId}
      AND payload ->> '$.parentToolUseId' IS ${event.parentToolUseId ?? null}`;
  };

  const saveToolOutput = (seq: number, output: string) => {
    const data = Bun.zstdCompressSync(encodeToolOutput(cutOutput(output, MAX_KEPT_CHARS)));
    return sql`INSERT INTO tool_outputs ${sql.insert({ seq, data })}`;
  };

  /** Keeps the files of a message for as long as its thread is there. */
  const claimAttachments = (event: AppEvent) => {
    if (event._tag !== "TurnStarted" && event._tag !== "TurnSteered" && event._tag !== "MessageQueued") {
      return Effect.void;
    }
    const { attachments = [] } = event._tag === "MessageQueued" ? event.message : event;
    if (attachments.length === 0) return Effect.void;
    const ids = attachments.map(({ id }) => id);
    return sql`UPDATE attachments SET thread_id = ${event.threadId} WHERE ${sql.in("id", ids)}`;
  };

  const appendUnlocked = Effect.fnUntraced(
    function* (reported: AppEvent) {
      const event = withPreview(reported);
      const threadId = "threadId" in event ? event.threadId : null;
      if (threadId !== null && event._tag !== "ThreadStarted" && !workspace.threads.has(threadId)) {
        return workspace.lastSeq;
      }
      if ("projectId" in event && event._tag !== "ProjectCreated" && !workspace.projects.has(event.projectId)) {
        return workspace.lastSeq;
      }
      const at = DateTime.formatIso(yield* DateTime.now);
      const { stored, next } = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* deleteSuperseded(event);
          const [inserted] = yield* sql<{ readonly seq: number }>`INSERT INTO events ${sql.insert({
            threadId: event._tag === "ThreadDeleted" ? null : threadId,
            type: event._tag,
            at,
            payload: encodeEvent(event),
          })} RETURNING seq`;
          const stored: StoredEvent = { seq: inserted!.seq, at, event };
          if (reported._tag === "ToolCompleted" && event !== reported)
            yield* saveToolOutput(stored.seq, reported.output);
          const next = { ...applyStoredEvent(workspace, stored), lastSeq: stored.seq };
          yield* saveChanges(next);
          yield* claimAttachments(event);
          return { stored, next };
        }),
      );
      workspace = next;
      yield* PubSub.publish(pubsub, stored);
      return stored.seq;
    },
    Effect.orDie,
    Effect.uninterruptible,
  );

  const append = Effect.fn("EventStore.append")(appendUnlocked, Semaphore.withPermits(lock, 1));

  const appendFrom = Effect.fn("EventStore.appendFrom")(
    (decide: (workspace: WorkspaceState) => ReadonlyArray<AppEvent>) =>
      Effect.suspend(() => Effect.forEach(decide(workspace), appendUnlocked, { discard: true })),
    Effect.uninterruptible,
    Semaphore.withPermits(lock, 1),
  );

  const reportedRows = new Set<number>();
  /** A row that can't be read, such as one written before its event changed, is left out with a warning. */
  const decodeEvents = Effect.fnUntraced(function* (rows: ReadonlyArray<EventRow>) {
    const events: Array<StoredEvent> = [];
    const unreadable: Array<number> = [];
    for (const { seq, at, payload } of rows) {
      const event = yield* Effect.option(decodeEvent(payload));
      if (event._tag === "Some") events.push({ seq, at, event: event.value });
      else if (!reportedRows.has(seq)) unreadable.push(seq);
    }
    if (unreadable.length > 0) {
      unreadable.forEach((seq) => reportedRows.add(seq));
      yield* Effect.logWarning(`Left out events that can't be read: seq ${unreadable.join(", ")}`);
    }
    return events;
  });

  const threadEvents = Effect.fn("EventStore.threadEvents")(function* (threadId: string, afterSeq: number) {
    const rows = yield* sql<EventRow>`SELECT seq, at, payload FROM events
      WHERE thread_id = ${threadId} AND seq > ${afterSeq} ORDER BY seq`;
    return yield* decodeEvents(rows);
  }, Effect.orDie);

  // By its thread, from the end of the log: going by the type would read the replies of all threads.
  const lastReply = Effect.fn("EventStore.lastReply")(function* (threadId: string) {
    const [row] = yield* sql<LastReply>`SELECT seq, at, payload ->> '$.text' AS text
      FROM events INDEXED BY events_thread
      WHERE thread_id = ${threadId} AND type = 'MessageCompleted'
        AND payload ->> '$.parentToolUseId' IS NULL AND payload ->> '$.text' <> ''
      ORDER BY seq DESC LIMIT 1`;
    return row;
  }, Effect.orDie);

  const memoVersions = Effect.fn("EventStore.memoVersions")(function* (memoId: string) {
    return yield* sql<ProjectMemoVersion>`SELECT seq AS version, at, payload ->> '$.title' AS title,
        payload ->> '$.text' AS text, payload ->> '$.by' AS by
      FROM events INDEXED BY events_type
      WHERE type = 'ProjectMemoSaved' AND payload ->> '$.memoId' = ${memoId}
      ORDER BY seq DESC`;
  }, Effect.orDie);

  const turnEvents = Effect.fn("EventStore.turnEvents")(function* (threadIds: ReadonlyArray<string>) {
    if (threadIds.length === 0) return [];
    const rows = yield* sql<EventRow>`SELECT seq, at, payload FROM events INDEXED BY events_thread
      WHERE ${sql.in("thread_id", threadIds)} AND type IN ('TurnStarted', 'TurnCompleted')
      ORDER BY seq`;
    return (yield* decodeEvents(rows)).filter(isTurnEvent);
  }, Effect.orDie);

  const turnUsage = Effect.fn("EventStore.turnUsage")(function* (threadIds: ReadonlyArray<string>) {
    if (threadIds.length === 0) return [];
    return yield* sql<ProjectThreadUsage>`SELECT thread_id, COUNT(*) AS turns,
        CAST(COALESCE(SUM(payload ->> '$.durationMs'), 0) AS INTEGER) AS duration_ms,
        SUM(payload ->> '$.costUsd') AS cost_usd
      FROM events INDEXED BY events_thread
      WHERE ${sql.in("thread_id", threadIds)} AND type = 'TurnCompleted'
      GROUP BY thread_id`;
  }, Effect.orDie);

  const toolOutput = Effect.fn("EventStore.toolOutput")(function* (seq: number) {
    const [row] = yield* sql<{ readonly data: Uint8Array<ArrayBuffer> }>`SELECT data FROM tool_outputs
      WHERE seq = ${seq}`.pipe(Effect.orDie);
    if (row === undefined) return yield* new ToolOutputNotFound({ seq });
    return yield* decodeToolOutput(Bun.zstdDecompressSync(row.data).toString()).pipe(Effect.orDie);
  });

  // Both subscribe first and then read: an event in between is in both, and its seq drops the second.
  const stream = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(pubsub);
      const now = workspace;
      return Stream.concat(
        Stream.succeed<EventMessage>(toSnapshot(now)),
        Stream.fromSubscription(subscription).pipe(Stream.filter(({ seq }) => seq > now.lastSeq)),
      );
    }),
  );

  const threadStream = (threadId: string, afterSeq: number) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(pubsub);
        const backlog = yield* threadEvents(threadId, afterSeq);
        const last = backlog.at(-1)?.seq ?? afterSeq;
        return Stream.concat(
          Stream.fromIterable(backlog),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter(({ seq, event }) => seq > last && "threadId" in event && event.threadId === threadId),
          ),
        );
      }),
    );

  const live = Stream.unwrap(Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription));

  const freeBytes = Effect.gen(function* () {
    const [free] = yield* sql<{ readonly freelistCount: number }>`PRAGMA freelist_count`;
    const [page] = yield* sql<{ readonly pageSize: number }>`PRAGMA page_size`;
    return free!.freelistCount * page!.pageSize;
  });
  /** Gives the space of deleted threads back to the disk; SQLite keeps it in the file otherwise. */
  const reclaimSpace = Effect.gen(function* () {
    while ((yield* freeBytes) > KEPT_FREE_BYTES) {
      yield* sql`PRAGMA incremental_vacuum(${sql.literal(`${RECLAIMED_PAGES}`)})`;
      yield* Effect.sleep("50 millis");
    }
  }).pipe(Effect.catch((err) => Effect.logWarning(`Could not give free space back to the disk: ${err.message}`)));

  yield* live.pipe(
    Stream.filter(({ event }) => event._tag === "ThreadDeleted"),
    Stream.runForEach(() => reclaimSpace),
    // What an earlier run did not get to.
    (onDelete) => Effect.andThen(reclaimSpace, onDelete),
    Effect.forkScoped,
  );

  return EventStore.of({
    append,
    appendFrom,
    workspace: Effect.sync(() => workspace),
    stream,
    threadEvents,
    lastReply,
    threadStream,
    memoVersions,
    turnEvents,
    turnUsage,
    toolOutput,
    live,
  });
});

const loadWorkspace = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const all = <S extends Schema.Constraint>(Result: S, table: string, order: string) =>
    SqlSchema.findAll({
      Request: Schema.Void,
      Result,
      execute: () => sql`SELECT * FROM ${sql(table)} ORDER BY ${sql(order)}`,
    })(undefined);
  const [last] = yield* sql<{ readonly seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq FROM events`;
  const threads = yield* all(ThreadRow, "threads", "createdSeq");
  const [settings = emptyWorkspace] = yield* all(SettingsRow, "settings", "id");
  return fromSnapshot({
    lastSeq: last!.seq,
    repositories: yield* all(RepositoryRow, "repositories", "addedSeq"),
    worktrees: yield* all(WorktreeRow, "worktrees", "createdSeq"),
    projects: yield* all(ProjectRow, "projects", "createdSeq"),
    threads: threads.map((thread): ThreadState => ({
      ...thread,
      status: thread.activeTurnId === null ? "idle" : "running",
    })),
    settings: settings.settings,
    agentPermissionModeSeq: settings.agentPermissionModeSeq,
  });
});

/** The event as it goes into the log: the same one, unless it has an output too long for it. */
const withPreview = (event: AppEvent): AppEvent =>
  event._tag === "ToolCompleted" && event.output.length > MAX_PREVIEW_CHARS
    ? { ...event, ...cutOutput(event.output, MAX_PREVIEW_CHARS) }
    : event;

const changes = <K, V>(before: ReadonlyMap<K, V>, after: ReadonlyMap<K, V>) => {
  if (before === after) return { saved: [], deleted: [] };
  return {
    saved: [...after].filter(([key, value]) => before.get(key) !== value).map(([, value]) => value),
    deleted: [...before.keys()].filter((key) => !after.has(key)),
  };
};
