import { homedir } from "node:os";
import { Context, Effect, FileSystem, Layer, Option, Predicate, Queue, Schema, Scope } from "effect";
import type { Socket } from "effect/socket";
import * as SocketMod from "effect/socket/Socket";
import {
  normalizeCwd,
  placeAt,
  TERMINAL_READ_BYTES,
  TerminalClientMessage,
  TerminalCreationFailed,
  type TerminalInfo,
  TerminalNotFound,
  TerminalServerMessage,
  type TerminalStatus,
  WorktreeNotFound,
} from "@hiramake/protocol";
import { CliAccess } from "../cli/CliAccess";
import { EventStore } from "../store/EventStore";
import { TerminalHistory } from "./TerminalHistory";
import { userShell } from "./userShell";

/** Until the page says how large it is. */
const INITIAL_SIZE = { cols: 80, rows: 24 };
const MIN_COLS = 2;
const MAX_COLS = 500;
const MIN_ROWS = 1;
const MAX_ROWS = 200;
/** How much of the kept output a page gets when it connects. */
const ATTACH_BYTES = 256 * 1024;
/** A page that was left behind goes on once it has no more than this to read. Above what it may leave untold. */
const CAUGHT_UP_BYTES = 2 * TERMINAL_READ_BYTES;
const PTY_FLUSH_TIMEOUT_MS = 100;
const PTY_KILL_TIMEOUT_MS = 300;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

interface TerminalLimitsConfig {
  readonly maxTotal: number;
  readonly maxPerWorktree: number;
  readonly maxScrollbackBytes: number;
  /** How much a page may have to read before it is left behind. At least `CAUGHT_UP_BYTES`. */
  readonly maxUnreadBytes: number;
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
    maxScrollbackBytes: 1024 * 1024,
    maxUnreadBytes: 1024 * 1024,
  }),
});

type OutboundFrame =
  | { readonly _tag: "Text"; readonly data: string }
  | { readonly _tag: "Binary"; readonly data: Uint8Array }
  | { readonly _tag: "Close"; readonly code: number; readonly reason: string };

interface Subscriber {
  readonly queue: Queue.Queue<OutboundFrame>;
  /** Output that was sent, and that the page has not said it read. */
  unreadBytes: number;
  /** Where in the output it was left, while it is behind. */
  leftAt: number | null;
  closing: boolean;
}

interface TerminalSession {
  readonly terminalId: string;
  readonly cwd: string;
  status: TerminalStatus;
  closed: boolean;
  readonly proc: Bun.Subprocess;
  readonly history: TerminalHistory;
  readonly subscribers: Set<Subscriber>;
}

const encodeServerMessage = Schema.encodeSync(Schema.fromJsonString(TerminalServerMessage));
const decodeClientMessage = Schema.decodeUnknownOption(Schema.fromJsonString(TerminalClientMessage));

const toTerminalInfo = ({ terminalId, cwd, status }: TerminalSession): TerminalInfo => ({ terminalId, cwd, status });

/** Manages interactive PTY terminal sessions per project or worktree. */
export class TerminalService extends Context.Service<
  TerminalService,
  {
    list(cwd?: string): Effect.Effect<ReadonlyArray<TerminalInfo>>;
    /** The terminal of that id, started unless it already runs in the folder. */
    open(input: {
      readonly terminalId: string;
      readonly cwd: string;
    }): Effect.Effect<TerminalInfo, WorktreeNotFound | TerminalCreationFailed>;
    close(terminalId: string): Effect.Effect<void, TerminalNotFound>;
    closeByCwd(cwd: string): Effect.Effect<void>;
    has(terminalId: string): Effect.Effect<boolean>;
    /** The shells that run, by their process ids. */
    readonly shells: Effect.Effect<ReadonlyMap<number, { readonly terminalId: string; readonly cwd: string }>>;
    attach(terminalId: string, socket: Socket.Socket): Effect.Effect<void, TerminalNotFound>;
    readonly closeAllSockets: Effect.Effect<void>;
  }
>()("hiramake/server/TerminalService") {
  static readonly layer = Layer.effect(
    TerminalService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const cli = yield* CliAccess;
      const fs = yield* FileSystem.FileSystem;
      const shellConfig = yield* TerminalShellConfig;
      const limits = yield* TerminalLimits;

      const sessions = new Map<string, TerminalSession>();
      const activeWriters = new Set<Socket.Writer>();

      const resolveTarget = Effect.fnUntraced(function* (rawCwd: string) {
        const cwd = normalizeCwd(rawCwd);
        if (placeAt(yield* store.workspace, cwd) === undefined) {
          return yield* new WorktreeNotFound({ path: rawCwd });
        }

        const stat = yield* fs.stat(cwd).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "Directory") {
          return yield* new TerminalCreationFailed({ cwd, message: `ディレクトリが存在しません: ${cwd}` });
        }

        return cwd;
      });

      const enqueueFrame = (sub: Subscriber, frame: OutboundFrame) => {
        if (!sub.closing) Queue.offerUnsafe(sub.queue, frame);
      };

      const enqueueOutput = (sub: Subscriber, data: Uint8Array) => {
        sub.unreadBytes += data.byteLength;
        enqueueFrame(sub, { _tag: "Binary", data });
      };

      const broadcastOutput = (session: TerminalSession, data: Uint8Array) => {
        const before = session.history.end;
        session.history.append(data);
        for (const sub of session.subscribers) {
          if (sub.leftAt !== null) continue;
          if (sub.unreadBytes > limits.maxUnreadBytes) sub.leftAt = before;
          else enqueueOutput(sub, data);
        }
      };

      /**
       * Goes on for a page that was behind, from where it was left, or from what is still kept. That may be more than
       * `maxUnreadBytes`, which only says when to stop: a page is never too far behind to go on.
       */
      const catchUp = (session: TerminalSession, sub: Subscriber) => {
        if (sub.leftAt === null || sub.unreadBytes > CAUGHT_UP_BYTES) return;
        const output = session.history.since(sub.leftAt) ?? session.history.tail(Infinity);
        sub.leftAt = null;
        enqueueOutput(sub, output);
      };

      const terminateSession = Effect.fn("TerminalService.terminateSession")(function* (session: TerminalSession) {
        if (session.closed) return;
        session.closed = true;
        // Unless another has taken its place.
        if (sessions.get(session.terminalId) === session) sessions.delete(session.terminalId);

        for (const sub of [...session.subscribers]) {
          session.subscribers.delete(sub);
          enqueueFrame(sub, { _tag: "Close", code: 1000, reason: "Terminal closed" });
          sub.closing = true;
        }

        session.proc.terminal?.close();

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
              await session.proc.exited;
            }
          });
        }
      });

      const list = (rawCwd?: string) =>
        Effect.sync(() => {
          const cwd = rawCwd === undefined ? undefined : normalizeCwd(rawCwd);
          return [...sessions.values()].filter((s) => cwd === undefined || s.cwd === cwd).map(toTerminalInfo);
        });

      const open = Effect.fn("TerminalService.open")(function* (input: {
        readonly terminalId: string;
        readonly cwd: string;
      }) {
        const { terminalId } = input;
        const cwd = yield* resolveTarget(input.cwd);

        const existing = sessions.get(terminalId);
        if (existing?.status === "running" && existing.cwd === cwd) return toTerminalInfo(existing);
        const others = [...sessions.values()].filter((s) => s !== existing);
        if (others.length >= limits.maxTotal) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: `ターミナルの上限（合計 ${limits.maxTotal} 個）に達しました`,
          });
        }
        if (others.filter((s) => s.cwd === cwd).length >= limits.maxPerWorktree) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: `この Worktree のターミナルの上限（${limits.maxPerWorktree} 個）に達しました`,
          });
        }

        let resolvePtyClosed!: () => void;
        const ptyClosed = new Promise<void>((resolve) => {
          resolvePtyClosed = resolve;
        });

        // eslint-disable-next-line prefer-const -- `data` below may look at it before it is set
        let session!: TerminalSession;

        const proc = yield* Effect.try({
          try: () =>
            Bun.spawn([...(shellConfig ?? userShell())], {
              cwd,
              env: {
                ...process.env,
                ...cli.environment({ _tag: "Terminal", cwd }),
                HOME: process.env.HOME ?? homedir(),
                TERM: "xterm-256color",
                COLORTERM: "truecolor",
                TERM_PROGRAM: "hiramake",
              },
              terminal: {
                ...INITIAL_SIZE,
                name: "xterm-256color",
                data(_term, data) {
                  if (session === undefined || session.closed) return;
                  // Bun may reuse the backing buffer across callbacks.
                  broadcastOutput(session, new Uint8Array(data));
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
          status: "running",
          closed: false,
          proc,
          history: new TerminalHistory(limits.maxScrollbackBytes),
          subscribers: new Set(),
        };
        sessions.set(terminalId, session);

        void proc.exited.then(async () => {
          await Promise.race([ptyClosed, Bun.sleep(PTY_FLUSH_TIMEOUT_MS)]);
          if (session.closed) return;
          session.status = "exited";
          session.proc.terminal?.close();
          const payload = encodeServerMessage({ _tag: "Exited" });
          for (const sub of session.subscribers) enqueueFrame(sub, { _tag: "Text", data: payload });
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
        const targets = Array.from(sessions.values()).filter((s) => s.cwd === cwd);
        yield* Effect.forEach(targets, terminateSession, { discard: true });
      });

      const has = (terminalId: string) => Effect.sync(() => sessions.has(terminalId));

      const shells = Effect.sync(
        () =>
          new Map(
            [...sessions.values()]
              .filter(({ status }) => status === "running")
              .map(({ proc, terminalId, cwd }) => [proc.pid, { terminalId, cwd }]),
          ),
      );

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
        const writer = yield* socket.writer;
        const readerOpt = yield* socket.reader.pipe(Effect.option);
        if (Option.isNone(readerOpt)) return;
        const reader = readerOpt.value;
        const queue = yield* Queue.unbounded<OutboundFrame>();

        const sub: Subscriber = {
          queue,
          unreadBytes: 0,
          leftAt: null,
          closing: false,
        };

        const attached = yield* Effect.sync(() => {
          const current = sessions.get(terminalId);
          if (current === undefined) return null;

          const readyJson = encodeServerMessage({ _tag: "Ready", status: current.status });
          enqueueFrame(sub, { _tag: "Text", data: readyJson });
          if (current.history.end > 0) enqueueOutput(sub, current.history.tail(ATTACH_BYTES));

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
            yield* writer.write(frame.data);
          }
        }).pipe(Effect.ignore, Effect.forkScoped);

        yield* Effect.gen(function* () {
          for (;;) {
            const batch = yield* reader.pull;
            for (const frame of batch) {
              // The page sends only text.
              const parsed = Predicate.isUint8Array(frame) ? Option.none() : decodeClientMessage(frame);
              if (Option.isNone(parsed)) continue;
              const msg = parsed.value;
              if (msg._tag === "Read") {
                sub.unreadBytes = Math.max(0, sub.unreadBytes - msg.bytes);
                catchUp(attached, sub);
              } else if (attached.status !== "running" || attached.closed) {
                continue;
              } else if (msg._tag === "Input") {
                attached.proc.terminal?.write(msg.data);
              } else {
                attached.proc.terminal?.resize(
                  clamp(msg.cols, MIN_COLS, MAX_COLS),
                  clamp(msg.rows, MIN_ROWS, MAX_ROWS),
                );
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
        shells,
        attach,
        closeAllSockets,
      });
    }),
  );
}
