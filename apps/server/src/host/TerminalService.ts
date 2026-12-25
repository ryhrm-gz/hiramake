import { homedir } from "node:os";
import { Context, DateTime, Effect, FileSystem, Layer, Option, Path, Predicate, Queue, Schema, Scope } from "effect";
import type { Socket } from "effect/socket";
import * as SocketMod from "effect/socket/Socket";
import {
  normalizeCwd,
  placeAt,
  TerminalClientMessage,
  TerminalCreationFailed,
  type TerminalInfo,
  TerminalNotFound,
  TerminalServerMessage,
  type TerminalStatus,
  WorktreeNotFound,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const MIN_COLS = 2;
const MAX_COLS = 500;
const MIN_ROWS = 1;
const MAX_ROWS = 200;
const MAX_SUBSCRIBER_BUFFER_BYTES = 4 * 1024 * 1024;
const PTY_FLUSH_TIMEOUT_MS = 100;
const PTY_KILL_TIMEOUT_MS = 300;

const clampCols = (cols: number | undefined): number => {
  if (cols === undefined || !Number.isFinite(cols)) return DEFAULT_COLS;
  return Math.min(MAX_COLS, Math.max(MIN_COLS, Math.trunc(cols)));
};

const clampRows = (rows: number | undefined): number => {
  if (rows === undefined || !Number.isFinite(rows)) return DEFAULT_ROWS;
  return Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.trunc(rows)));
};

export interface TerminalLimitsConfig {
  readonly maxTotal: number;
  readonly maxPerWorktree: number;
  readonly maxScrollbackBytes: number;
}

/** Command (argv) used to spawn terminal shells; defaults to the user's login shell. */
export const TerminalShellConfig = Context.Reference<ReadonlyArray<string> | undefined>(
  "hiramake/server/TerminalShellConfig",
  { defaultValue: () => undefined },
);

/** Session count and scrollback limits enforced by `TerminalService`. */
export const TerminalLimits = Context.Reference<TerminalLimitsConfig>("hiramake/server/TerminalLimits", {
  defaultValue: () => ({
    maxTotal: 32,
    maxPerWorktree: 8,
    maxScrollbackBytes: 256 * 1024,
  }),
});

type OutboundFrame =
  | { readonly _tag: "Text"; readonly data: string }
  | { readonly _tag: "Binary"; readonly data: Uint8Array }
  | { readonly _tag: "Close"; readonly code: number; readonly reason: string };

interface Subscriber {
  readonly queue: Queue.Queue<OutboundFrame>;
  readonly writer: Socket.Writer;
  pendingBytes: number;
  closing: boolean;
}

interface TerminalSession {
  readonly terminalId: string;
  readonly cwd: string;
  readonly shell: string;
  readonly title: string;
  readonly createdAt: string;
  cols: number;
  rows: number;
  status: TerminalStatus;
  exitCode: number | null;
  closed: boolean;
  readonly proc: Bun.Subprocess;
  readonly scrollbackChunks: Array<Uint8Array>;
  scrollbackBytes: number;
  readonly subscribers: Set<Subscriber>;
}

const textEncoder = new TextEncoder();
const encodeServerMessage = Schema.encodeSync(Schema.fromJsonString(TerminalServerMessage));
const decodeClientMessage = Schema.decodeUnknownOption(Schema.fromJsonString(TerminalClientMessage));

const toTerminalInfo = (s: TerminalSession): TerminalInfo => ({
  terminalId: s.terminalId,
  cwd: s.cwd,
  shell: s.shell,
  title: s.title,
  cols: s.cols,
  rows: s.rows,
  status: s.status,
  exitCode: s.exitCode,
  createdAt: s.createdAt,
});

const frameByteLength = (frame: OutboundFrame): number => {
  switch (frame._tag) {
    case "Binary":
      return frame.data.byteLength;
    case "Text":
      return textEncoder.encode(frame.data).byteLength;
    case "Close":
      return 0;
  }
};

const concatChunks = (chunks: ReadonlyArray<Uint8Array>, totalBytes: number): Uint8Array => {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

/** Manages interactive PTY terminal sessions per project or worktree. */
export class TerminalService extends Context.Service<
  TerminalService,
  {
    list(cwd?: string): Effect.Effect<ReadonlyArray<TerminalInfo>>;
    /** The terminal of that id, started unless it already runs in the folder. */
    open(input: {
      readonly terminalId: string;
      readonly cwd: string;
      readonly cols?: number | undefined;
      readonly rows?: number | undefined;
    }): Effect.Effect<TerminalInfo, WorktreeNotFound | TerminalCreationFailed>;
    close(terminalId: string): Effect.Effect<void, TerminalNotFound>;
    closeByCwd(cwd: string): Effect.Effect<void>;
    has(terminalId: string): Effect.Effect<boolean>;
    attach(terminalId: string, socket: Socket.Socket): Effect.Effect<void, TerminalNotFound>;
    readonly closeAllSockets: Effect.Effect<void>;
  }
>()("hiramake/server/TerminalService") {
  static readonly layer = Layer.effect(
    TerminalService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const shellConfig = yield* TerminalShellConfig;
      const limits = yield* TerminalLimits;

      const sessions = new Map<string, TerminalSession>();
      const activeWriters = new Set<Socket.Writer>();

      const resolveTarget = Effect.fnUntraced(function* (rawCwd: string) {
        const cwd = normalizeCwd(rawCwd);
        if (cwd === "") return yield* new WorktreeNotFound({ path: rawCwd });

        if (placeAt(yield* store.workspace, cwd) === undefined) {
          return yield* new WorktreeNotFound({ path: rawCwd });
        }

        const stat = yield* fs.stat(cwd).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "Directory") {
          return yield* new TerminalCreationFailed({ cwd, message: `ディレクトリが存在しません: ${cwd}` });
        }

        return cwd;
      });

      const resolveShellCommand = Effect.fnUntraced(function* () {
        if (shellConfig !== undefined && shellConfig.length > 0) {
          return [...shellConfig];
        }
        const envShell = process.env.SHELL?.trim();
        let shell = envShell && envShell !== "" ? envShell : undefined;
        if (shell === undefined && process.platform === "darwin") {
          if (yield* fs.exists("/bin/zsh").pipe(Effect.orElseSucceed(() => false))) {
            shell = "/bin/zsh";
          }
        }
        if (shell === undefined && (yield* fs.exists("/bin/bash").pipe(Effect.orElseSucceed(() => false)))) {
          shell = "/bin/bash";
        }
        shell ??= "/bin/sh";

        const base = path.basename(shell);
        if (base === "zsh" || base === "bash" || base === "fish") {
          return [shell, "-l"];
        }
        return [shell];
      });

      const enqueueFrame = (session: TerminalSession, sub: Subscriber, frame: OutboundFrame) => {
        if (sub.closing) return;
        const bytes = frameByteLength(frame);
        if (frame._tag !== "Close" && sub.pendingBytes + bytes > MAX_SUBSCRIBER_BUFFER_BYTES) {
          sub.closing = true;
          session.subscribers.delete(sub);
          Queue.offerUnsafe(sub.queue, { _tag: "Close", code: 1008, reason: "Slow consumer" });
          return;
        }
        sub.pendingBytes += bytes;
        Queue.offerUnsafe(sub.queue, frame);
      };

      const broadcastFrame = (session: TerminalSession, frame: OutboundFrame) => {
        for (const sub of [...session.subscribers]) {
          enqueueFrame(session, sub, frame);
        }
      };

      const appendScrollback = (session: TerminalSession, chunk: Uint8Array) => {
        if (limits.maxScrollbackBytes <= 0 || chunk.byteLength === 0) return;
        const kept =
          chunk.byteLength > limits.maxScrollbackBytes
            ? chunk.slice(chunk.byteLength - limits.maxScrollbackBytes)
            : chunk;
        session.scrollbackChunks.push(kept);
        session.scrollbackBytes += kept.byteLength;
        while (session.scrollbackBytes > limits.maxScrollbackBytes && session.scrollbackChunks.length > 0) {
          const head = session.scrollbackChunks[0]!;
          const excess = session.scrollbackBytes - limits.maxScrollbackBytes;
          if (head.byteLength <= excess) {
            session.scrollbackChunks.shift();
            session.scrollbackBytes -= head.byteLength;
          } else {
            session.scrollbackChunks[0] = head.slice(excess);
            session.scrollbackBytes -= excess;
          }
        }
      };

      const terminateSession = Effect.fn("TerminalService.terminateSession")(function* (session: TerminalSession) {
        if (session.closed) return;
        session.closed = true;
        // Unless another has taken its place.
        if (sessions.get(session.terminalId) === session) sessions.delete(session.terminalId);

        for (const sub of [...session.subscribers]) {
          session.subscribers.delete(sub);
          enqueueFrame(session, sub, { _tag: "Close", code: 1000, reason: "Terminal closed" });
          sub.closing = true;
        }

        try {
          session.proc.terminal?.close();
        } catch {
          // ignore
        }

        if (session.status === "running") {
          try {
            session.proc.kill("SIGHUP");
          } catch {
            // ignore
          }
          yield* Effect.promise(async () => {
            const outcome = await Promise.race([
              session.proc.exited.then(() => "exited" as const),
              Bun.sleep(PTY_KILL_TIMEOUT_MS).then(() => "timeout" as const),
            ]);
            if (outcome === "timeout") {
              try {
                session.proc.kill("SIGKILL");
              } catch {
                // ignore
              }
              await session.proc.exited.catch(() => undefined);
            }
          }).pipe(Effect.ignore);
        }
      });

      const list = (rawCwd?: string) =>
        Effect.sync(() => {
          if (rawCwd === undefined) {
            return Array.from(sessions.values(), toTerminalInfo);
          }
          const cwd = normalizeCwd(rawCwd);
          const out: Array<TerminalInfo> = [];
          for (const session of sessions.values()) {
            if (session.cwd === cwd) out.push(toTerminalInfo(session));
          }
          return out;
        });

      const open = Effect.fn("TerminalService.open")(function* (input: {
        readonly terminalId: string;
        readonly cwd: string;
        readonly cols?: number | undefined;
        readonly rows?: number | undefined;
      }) {
        const { terminalId } = input;
        const cwd = yield* resolveTarget(input.cwd);
        const cmd = yield* resolveShellCommand();
        const createdAt = DateTime.formatIso(yield* DateTime.now);

        const existing = sessions.get(terminalId);
        if (existing?.status === "running" && existing.cwd === cwd) return toTerminalInfo(existing);
        const others = [...sessions.values()].filter((s) => s !== existing);
        if (others.length >= limits.maxTotal) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: `ターミナルの最大数（合計 ${limits.maxTotal} 個）に達しました`,
          });
        }
        if (others.filter((s) => s.cwd === cwd).length >= limits.maxPerWorktree) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: `この Worktree のターミナル最大数（${limits.maxPerWorktree} 個）に達しました`,
          });
        }

        const shell = cmd[0] ?? "/bin/sh";
        const title = path.basename(shell) || shell;
        const cols = clampCols(input.cols);
        const rows = clampRows(input.rows);

        let resolvePtyClosed!: () => void;
        const ptyClosed = new Promise<void>((resolve) => {
          resolvePtyClosed = resolve;
        });

        // eslint-disable-next-line prefer-const -- `data` below may look at it before it is set
        let session!: TerminalSession;

        const proc = yield* Effect.try({
          try: () =>
            Bun.spawn(cmd, {
              cwd,
              env: {
                ...process.env,
                HOME: process.env.HOME ?? homedir(),
                TERM: "xterm-256color",
                COLORTERM: "truecolor",
                TERM_PROGRAM: "hiramake",
              },
              terminal: {
                cols,
                rows,
                name: "xterm-256color",
                data(_term, data) {
                  if (session === undefined || session.closed) return;
                  // Bun may reuse the backing buffer across callbacks.
                  const copy = new Uint8Array(data);
                  appendScrollback(session, copy);
                  broadcastFrame(session, { _tag: "Binary", data: copy });
                },
                exit() {
                  resolvePtyClosed();
                },
              },
            }),
          catch: (err) =>
            new TerminalCreationFailed({
              cwd,
              message: err instanceof Error ? err.message : String(err),
            }),
        });

        session = {
          terminalId,
          cwd,
          shell,
          title,
          createdAt,
          cols,
          rows,
          status: "running",
          exitCode: null,
          closed: false,
          proc,
          scrollbackChunks: [],
          scrollbackBytes: 0,
          subscribers: new Set(),
        };
        sessions.set(terminalId, session);

        // Bun's terminal.exit exitCode is PTY EOF status (0/1), not the child exit code.
        void proc.exited.then(async (exitCode) => {
          await Promise.race([ptyClosed, Bun.sleep(PTY_FLUSH_TIMEOUT_MS)]);
          if (session.closed) return;
          session.status = "exited";
          session.exitCode = exitCode;
          try {
            session.proc.terminal?.close();
          } catch {
            // ignore
          }
          const signal = proc.signalCode != null ? String(proc.signalCode) : null;
          const payload = encodeServerMessage({ _tag: "Exited", exitCode, signal });
          broadcastFrame(session, { _tag: "Text", data: payload });
        });

        if (existing !== undefined) yield* terminateSession(existing);
        return toTerminalInfo(session);
      });

      const close = Effect.fn("TerminalService.close")(function* (terminalId: string) {
        const session = sessions.get(terminalId);
        if (session === undefined) {
          return yield* new TerminalNotFound({ terminalId });
        }
        yield* terminateSession(session);
      });

      const closeByCwd = Effect.fn("TerminalService.closeByCwd")(function* (rawCwd: string) {
        const cwd = normalizeCwd(rawCwd);
        if (cwd === "") return;
        const targets = Array.from(sessions.values()).filter((s) => s.cwd === cwd);
        yield* Effect.forEach(targets, terminateSession, { discard: true });
      });

      const has = (terminalId: string) =>
        Effect.sync(() => {
          const session = sessions.get(terminalId);
          return session !== undefined && !session.closed;
        });

      const closeAllSockets = Effect.suspend(() =>
        Effect.forEach(
          [...activeWriters],
          (writer) => writer.write(new SocketMod.CloseEvent(1001, "Server shutting down")).pipe(Effect.ignore),
          { discard: true },
        ),
      );

      const attachScoped = Effect.fn("TerminalService.attach")(function* (
        terminalId: string,
        socket: Socket.Socket,
      ): Effect.fn.Return<void, TerminalNotFound, Scope.Scope> {
        const existing = sessions.get(terminalId);
        if (existing === undefined || existing.closed) {
          return yield* new TerminalNotFound({ terminalId });
        }

        const writer = yield* socket.writer;
        const readerOpt = yield* socket.reader.pipe(Effect.option);
        if (Option.isNone(readerOpt)) return;
        const reader = readerOpt.value;
        const queue = yield* Queue.unbounded<OutboundFrame>();

        const sub: Subscriber = {
          queue,
          writer,
          pendingBytes: 0,
          closing: false,
        };

        const attached = yield* Effect.sync(() => {
          const current = sessions.get(terminalId);
          if (current === undefined || current.closed) return null;

          const readyJson = encodeServerMessage({
            _tag: "Ready",
            terminalId: current.terminalId,
            status: current.status,
            exitCode: current.exitCode,
            cols: current.cols,
            rows: current.rows,
          });
          enqueueFrame(current, sub, { _tag: "Text", data: readyJson });

          if (current.scrollbackBytes > 0) {
            const snapshot = concatChunks(current.scrollbackChunks, current.scrollbackBytes);
            enqueueFrame(current, sub, { _tag: "Binary", data: snapshot });
          }

          current.subscribers.add(sub);
          activeWriters.add(writer);
          return current;
        });

        if (attached === null) {
          yield* Queue.shutdown(queue);
          return yield* new TerminalNotFound({ terminalId });
        }

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            attached.subscribers.delete(sub);
            activeWriters.delete(writer);
            sub.closing = true;
            Queue.shutdownUnsafe(queue);
          }),
        );

        yield* Effect.gen(function* () {
          for (;;) {
            const frame = yield* Queue.take(queue);
            if (frame._tag === "Close") {
              yield* writer.write(new SocketMod.CloseEvent(frame.code, frame.reason)).pipe(Effect.ignore);
              break;
            }
            sub.pendingBytes = Math.max(0, sub.pendingBytes - frameByteLength(frame));
            yield* writer.write(frame.data);
          }
        }).pipe(Effect.ignore, Effect.forkScoped);

        yield* Effect.gen(function* () {
          for (;;) {
            const batch = yield* reader.pull;
            for (const frame of batch) {
              if (Predicate.isUint8Array(frame)) {
                if (attached.status === "running" && !attached.closed) {
                  attached.proc.terminal?.write(new Uint8Array(frame));
                }
              } else {
                const parsed = decodeClientMessage(frame);
                if (Option.isNone(parsed)) continue;
                const msg = parsed.value;
                if (msg._tag === "Input") {
                  if (attached.status === "running" && !attached.closed) {
                    attached.proc.terminal?.write(msg.data);
                  }
                } else {
                  const cols = clampCols(msg.cols);
                  const rows = clampRows(msg.rows);
                  attached.cols = cols;
                  attached.rows = rows;
                  if (attached.status === "running" && !attached.closed) {
                    attached.proc.terminal?.resize(cols, rows);
                  }
                }
              }
            }
          }
        }).pipe(Effect.ignore);
      });

      const attach = (terminalId: string, socket: Socket.Socket): Effect.Effect<void, TerminalNotFound> =>
        Effect.scoped(attachScoped(terminalId, socket));

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          yield* closeAllSockets;
          yield* Effect.forEach([...sessions.values()], terminateSession, { discard: true, concurrency: "unbounded" });
        }),
      );

      return TerminalService.of({
        list,
        open,
        close,
        closeByCwd,
        has,
        attach,
        closeAllSockets,
      });
    }),
  );
}
