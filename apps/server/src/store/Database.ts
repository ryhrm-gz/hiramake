import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun";
import { Effect, Layer, String } from "effect";
import { SqlClient } from "effect/sql";

/**
 * The tables as they are now. Until the app is released, a change is made right here, without a migration, and the
 * state folder is deleted (see "Backward compatibility" in AGENTS.md).
 */
const initial = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE repositories (
    repository_id TEXT PRIMARY KEY,
    cwd           TEXT NOT NULL UNIQUE,
    name          TEXT,
    branch        TEXT,
    commands      TEXT NOT NULL, -- JSON
    icon          TEXT,
    added_seq     INTEGER NOT NULL,
    removed       INTEGER NOT NULL
  ) STRICT`;

  yield* sql`CREATE TABLE worktrees (
    worktree_id   TEXT PRIMARY KEY,
    repository_id TEXT NOT NULL REFERENCES repositories (repository_id),
    path          TEXT NOT NULL,
    branch        TEXT NOT NULL,
    title         TEXT,
    setup         TEXT, -- JSON
    created_seq   INTEGER NOT NULL,
    removed       INTEGER NOT NULL
  ) STRICT`;
  yield* sql`CREATE UNIQUE INDEX worktrees_path ON worktrees (path) WHERE removed = 0`;

  yield* sql`CREATE TABLE projects (
    project_id     TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    goal           TEXT NOT NULL,
    instructions   TEXT NOT NULL,
    brief_version  INTEGER NOT NULL,
    repository_ids TEXT NOT NULL, -- JSON
    folder         TEXT NOT NULL UNIQUE,
    lead_id        TEXT NOT NULL,
    settings       TEXT NOT NULL, -- JSON
    paused         TEXT,
    usage_resume   INTEGER,
    threads            TEXT NOT NULL, -- JSON
    timers             TEXT NOT NULL, -- JSON
    actions            TEXT NOT NULL, -- JSON
    notified_approvals TEXT NOT NULL, -- JSON
    memos              TEXT NOT NULL, -- JSON, without their texts
    patrol         TEXT NOT NULL, -- JSON
    created_seq    INTEGER NOT NULL
  ) STRICT`;

  yield* sql`CREATE TABLE threads (
    thread_id           TEXT PRIMARY KEY,
    repository_id       TEXT REFERENCES repositories (repository_id), -- null for the lead of a project
    worktree_id         TEXT REFERENCES worktrees (worktree_id),
    title               TEXT,
    provider            TEXT NOT NULL,
    cwd                 TEXT NOT NULL,
    model               TEXT,
    effort              TEXT,
    permission_mode     TEXT,
    permission_mode_seq INTEGER NOT NULL,
    git_action          TEXT,
    provider_session_id TEXT,
    active_turn_id      TEXT,
    turn_started_at     TEXT,
    queued_messages     TEXT NOT NULL, -- JSON
    stopped             INTEGER NOT NULL,
    unread              INTEGER NOT NULL,
    failed              INTEGER NOT NULL,
    last_active_at      TEXT NOT NULL,
    created_seq         INTEGER NOT NULL,
    pending_approvals   TEXT NOT NULL, -- JSON
    delegated_by        TEXT,
    delegates           TEXT NOT NULL, -- JSON
    context             TEXT, -- JSON
    usage_stop          TEXT, -- JSON
    project             TEXT -- JSON
  ) STRICT`;

  // The files themselves are in AttachmentStore's folder. thread_id is null until a message that names the file is
  // sent, and again once the thread is deleted: either way the file is to go.
  yield* sql`CREATE TABLE attachments (
    id          TEXT PRIMARY KEY,
    thread_id   TEXT REFERENCES threads (thread_id) ON DELETE SET NULL,
    name        TEXT NOT NULL,
    mime_type   TEXT NOT NULL,
    size        INTEGER NOT NULL,
    uploaded_at TEXT NOT NULL
  ) STRICT`;
  yield* sql`CREATE INDEX attachments_thread ON attachments (thread_id)`;

  // The pages that agents show in their replies. Each is kept as it was given, for as long as its thread.
  yield* sql`CREATE TABLE artifacts (
    id         TEXT PRIMARY KEY,
    thread_id  TEXT NOT NULL REFERENCES threads (thread_id) ON DELETE CASCADE,
    html       TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT`;
  yield* sql`CREATE INDEX artifacts_thread ON artifacts (thread_id)`;

  // One row.
  yield* sql`CREATE TABLE settings (
    id                        INTEGER PRIMARY KEY CHECK (id = 1),
    settings                  TEXT NOT NULL, -- JSON
    agent_permission_mode_seq TEXT NOT NULL  -- JSON
  ) STRICT`;

  // thread_id is null for what outlives every thread: repositories, worktrees, projects, settings, and that a thread was
  // deleted.
  // Deferred, because a thread's row needs the seq of the event that started it.
  yield* sql`CREATE TABLE events (
    seq       INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT REFERENCES threads (thread_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    type      TEXT NOT NULL,
    at        TEXT NOT NULL,
    payload   TEXT NOT NULL -- JSON
  ) STRICT`;
  yield* sql`CREATE INDEX events_thread ON events (thread_id, seq)`;
  yield* sql`CREATE INDEX events_type ON events (type, seq)`;

  // Outputs too long for their ToolCompleted, which has only a preview.
  yield* sql`CREATE TABLE tool_outputs (
    seq  INTEGER PRIMARY KEY REFERENCES events (seq) ON DELETE CASCADE,
    data BLOB NOT NULL -- JSON, compressed with zstd
  ) STRICT`;
});

const prepare = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // This one only works before anything is written to the file, which switching to WAL already does.
  yield* sql`PRAGMA auto_vacuum = INCREMENTAL`;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA foreign_keys = ON`;
  yield* SqliteMigrator.run({ loader: SqliteMigrator.fromRecord({ "0001_initial": initial }) });
});

/** The SQLite file, with its tables. Columns are snake_case in SQL and camelCase in rows. */
export const layer = (filename: string) =>
  Layer.effectDiscard(prepare).pipe(
    Layer.provideMerge(
      SqliteClient.layer({
        filename,
        disableWAL: true,
        transformQueryNames: String.camelToSnake,
        transformResultNames: String.snakeToCamel,
      }),
    ),
  );
