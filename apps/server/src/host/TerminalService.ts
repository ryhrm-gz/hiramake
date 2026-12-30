import { homedir } from "node:os";
import { Context, Effect, FileSystem, Layer, Option, Predicate, PubSub, Queue, Schema, Scope, Stream } from "effect";
import type { Socket } from "effect/socket";
import * as SocketMod from "effect/socket/Socket";
import {
  normalizeCwd,
  placeAt,
  type RunName,
  runNameOf,
  TERMINAL_READ_BYTES,
  TerminalClientMessage,
  TerminalCreationFailed,
  type TerminalInfo,
  terminalNameOf,
  TerminalNotFound,
  TerminalServerMessage,
  type TerminalStatus,
  TerminalsUpdated,
  WorktreeNotFound,
} from "@hiramake/protocol";
import { CliAccess } from "../cli/CliAccess";
import { serverMessages } from "./ServerLanguage";
import { placeVariables, signalGroup, WorktreeShell } from "../repositories/worktreeCommand";
import { EventStore } from "../store/EventStore";
import { TerminalHistory } from "./TerminalHistory";
import { type TerminalText, terminalText } from "./terminalText";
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
/** How long a run may take to end once it is stopped. The app does not wait for the server for longer than ten seconds. */
const RUN_KILL_TIMEOUT_MS = 3_000;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Of the terminals with a shell: a folder has one of each run command at most. */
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
  readonly run: RunName | null;
  status: TerminalStatus;
  exitCode: number | null;
  /** The user has ended the run. */
  stopped: boolean;
  closed: boolean;
  readonly proc: Bun.Subprocess;
  /** Once `status` tells that it has ended, or it was closed. */
  readonly ended: Promise<void>;
  readonly history: TerminalHistory;
  size: { readonly cols: number; readonly rows: number };
  readonly subscribers: Set<Subscriber>;
}

const encodeServerMessage = Schema.encodeSync(Schema.fromJsonString(TerminalServerMessage));
const decodeClientMessage = Schema.decodeUnknownOption(Schema.fromJsonString(TerminalClientMessage));

const toTerminalInfo = ({ terminalId, cwd, run, status, exitCode }: TerminalSession): TerminalInfo => ({
  terminalId,
  cwd,
  run,
  status,
  exitCode,
});

const kill = (proc: Bun.Subprocess, signal: NodeJS.Signals): void => {
  try {
    proc.kill(signal);
  } catch {
    // It has ended.
  }
};

const endsWithin = (proc: Bun.Subprocess, ms: number): Promise<boolean> =>
  Promise.race([proc.exited.then(() => true), Bun.sleep(ms).then(() => false)]);

/** Ends a shell, whose terminal is gone. */
const hangUp = async (proc: Bun.Subprocess): Promise<void> => {
  kill(proc, "SIGHUP");
  if (await endsWithin(proc, PTY_KILL_TIMEOUT_MS)) return;
  kill(proc, "SIGKILL");
  await proc.exited;
};

/**
 * Ends all that the run command has started, as Ctrl+C does: with that, unlike with SIGTERM, a shell waits for the
 * command it runs to end.
 */
const interruptRun = async (proc: Bun.Subprocess): Promise<void> => {
  signalGroup(proc.pid, "SIGINT");
  if (await endsWithin(proc, RUN_KILL_TIMEOUT_MS)) {
    // What a script has put in the background ignores SIGINT.
    signalGroup(proc.pid, "SIGTERM");
    return;
  }
  signalGroup(proc.pid, "SIGKILL");
  await proc.exited;
};

/** What a shell runs for: a terminal, and the name of the run command in it, if it is not the user's. */
export interface TerminalShell {
  readonly terminalId: string;
  readonly cwd: string;
  readonly run: string | null;
}

/** Manages interactive PTY terminal sessions per repository or worktree, and the runs of the repositories' run commands. */
export class TerminalService extends Context.Service<
  TerminalService,
  {
    list(cwd?: string): Effect.Effect<ReadonlyArray<TerminalInfo>>;
    /** The terminal of that id, started unless it already runs in the folder. */
    open(input: {
      readonly terminalId: string;
      readonly cwd: string;
    }): Effect.Effect<TerminalInfo, WorktreeNotFound | TerminalCreationFailed>;
    /** One of the repository's run commands in the folder, started unless it already runs there. */
    run(cwd: string, runId: string): Effect.Effect<TerminalInfo, WorktreeNotFound | TerminalCreationFailed>;
    /** Ends what runs in it, and keeps its output. */
    stop(terminalId: string): Effect.Effect<void, TerminalNotFound>;
    close(terminalId: string): Effect.Effect<void, TerminalNotFound>;
    closeByCwd(cwd: string): Effect.Effect<void>;
    has(terminalId: string): Effect.Effect<boolean>;
    /** The last lines on the terminal that messages call `name` (`terminalNameOf`) in the folder. */
    read(input: {
      readonly cwd: string;
      readonly name: string;
      readonly lines: number;
    }): Effect.Effect<TerminalText & { readonly terminal: TerminalInfo }, TerminalNotFound>;
    /** The shells that run, those of the run commands included, by their process ids. */
    readonly shells: Effect.Effect<ReadonlyMap<number, TerminalShell>>;
    attach(terminalId: string, socket: Socket.Socket): Effect.Effect<void, TerminalNotFound>;
    readonly closeAllSockets: Effect.Effect<void>;
    /** Tells of each terminal and run that starts or ends from now on. */
    readonly updates: Stream.Stream<TerminalsUpdated>;
  }
>()("hiramake/server/TerminalService") {
  static readonly layer = Layer.effect(
    TerminalService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const cli = yield* CliAccess;
      const fs = yield* FileSystem.FileSystem;
      const shellConfig = yield* TerminalShellConfig;
      const runShell = yield* WorktreeShell;
      const limits = yield* TerminalLimits;
      const pubsub = yield* Effect.acquireRelease(PubSub.unbounded<TerminalsUpdated>(), PubSub.shutdown);

      const sessions = new Map<string, TerminalSession>();
      const activeWriters = new Set<Socket.Writer>();
      /** The runs that are being ended, by `runKey`: until then the same command is not started there again. */
      const endingRuns = new Map<string, Promise<void>>();
      const runKey = (cwd: string, runId: string) => `${runId}\n${cwd}`;

      const tellOf = (cwd: string) => PubSub.publishUnsafe(pubsub, TerminalsUpdated.make({ cwd }));

      const endRun = (cwd: string, { runId }: RunName, proc: Bun.Subprocess): Promise<void> => {
        const key = runKey(cwd, runId);
        const ending = endingRuns.get(key) ?? interruptRun(proc).finally(() => endingRuns.delete(key));
        endingRuns.set(key, ending);
        return ending;
      };

      /** Ends what runs in the terminal. */
      const end = ({ cwd, run, proc }: TerminalSession): Promise<void> =>
        run === null ? hangUp(proc) : endRun(cwd, run, proc);

      const resolveTarget = Effect.fnUntraced(function* (rawCwd: string) {
        const cwd = normalizeCwd(rawCwd);
        if (placeAt(yield* store.workspace, cwd) === undefined) {
          return yield* new WorktreeNotFound({ path: rawCwd });
        }

        const stat = yield* fs.stat(cwd).pipe(Effect.option);
        if (Option.isNone(stat) || stat.value.type !== "Directory") {
          return yield* new TerminalCreationFailed({
            cwd,
            message: serverMessages()("terminal.directoryMissing", { cwd }),
          });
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

        // Of a run only then, as it may still say something while it ends.
        if (session.run !== null && session.status === "running") yield* Effect.promise(() => end(session));
        session.proc.terminal?.close();
        if (session.run === null && session.status === "running") yield* Effect.promise(() => end(session));
        tellOf(session.cwd);
      });

      const list = (rawCwd?: string) =>
        Effect.sync(() => {
          const cwd = rawCwd === undefined ? undefined : normalizeCwd(rawCwd);
          return [...sessions.values()].filter((s) => cwd === undefined || s.cwd === cwd).map(toTerminalInfo);
        });

      const spawn = Effect.fnUntraced(function* ({
        terminalId,
        cwd,
        run,
        argv,
        env,
      }: {
        readonly terminalId: string;
        readonly cwd: string;
        readonly run: RunName | null;
        readonly argv: ReadonlyArray<string>;
        readonly env?: Readonly<Record<string, string>>;
      }) {
        let resolvePtyClosed!: () => void;
        const ptyClosed = new Promise<void>((resolve) => {
          resolvePtyClosed = resolve;
        });

        // eslint-disable-next-line prefer-const -- `data` below may look at it before it is set
        let session!: TerminalSession;

        const proc = yield* Effect.try({
          try: () =>
            Bun.spawn([...argv], {
              cwd,
              env: {
                ...process.env,
                ...cli.environment({ _tag: "Terminal", cwd }),
                HOME: process.env.HOME ?? homedir(),
                TERM: "xterm-256color",
                COLORTERM: "truecolor",
                TERM_PROGRAM: "hiramake",
                ...env,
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

        const ended = proc.exited.then(async () => {
          await Promise.race([ptyClosed, Bun.sleep(PTY_FLUSH_TIMEOUT_MS)]);
          if (session.closed) return;
          session.status = "exited";
          session.exitCode = session.stopped ? null : proc.exitCode;
          session.proc.terminal?.close();
          const payload = encodeServerMessage({ _tag: "Exited" });
          for (const sub of session.subscribers) enqueueFrame(sub, { _tag: "Text", data: payload });
          tellOf(cwd);
        });

        session = {
          terminalId,
          cwd,
          run,
          status: "running",
          exitCode: null,
          stopped: false,
          closed: false,
          proc,
          ended,
          history: new TerminalHistory(limits.maxScrollbackBytes),
          size: INITIAL_SIZE,
          subscribers: new Set(),
        };
        sessions.set(terminalId, session);
        tellOf(cwd);
        return session;
      });

      const open = Effect.fn("TerminalService.open")(function* (input: {
        readonly terminalId: string;
        readonly cwd: string;
      }) {
        const { terminalId } = input;
        const cwd = yield* resolveTarget(input.cwd);

        const existing = sessions.get(terminalId);
        if (existing !== undefined && existing.run !== null) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: serverMessages()("terminal.usedByRun", { terminalId }),
          });
        }
        if (existing?.status === "running" && existing.cwd === cwd) return toTerminalInfo(existing);
        const others = [...sessions.values()].filter((s) => s !== existing && s.run === null);
        if (others.length >= limits.maxTotal) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: serverMessages()("terminal.limitTotal", { maxTotal: limits.maxTotal }),
          });
        }
        if (others.filter((s) => s.cwd === cwd).length >= limits.maxPerWorktree) {
          return yield* new TerminalCreationFailed({
            cwd,
            message: serverMessages()("terminal.limitWorktree", { maxPerWorktree: limits.maxPerWorktree }),
          });
        }

        const session = yield* spawn({ terminalId, cwd, run: null, argv: shellConfig ?? userShell() });
        if (existing !== undefined) yield* terminateSession(existing);
        return toTerminalInfo(session);
      });

      const run = Effect.fn("TerminalService.run")(function* (rawCwd: string, runId: string) {
        const cwd = yield* resolveTarget(rawCwd);
        // Two at once would want the same port.
        const key = runKey(cwd, runId);
        for (let ending = endingRuns.get(key); ending !== undefined; ending = endingRuns.get(key)) {
          yield* Effect.promise(() => ending!);
        }

        const place = placeAt(yield* store.workspace, cwd);
        if (place === undefined) return yield* new WorktreeNotFound({ path: rawCwd });
        const { repository, worktree } = place;
        const previous = [...sessions.values()].find((session) => session.run?.runId === runId && session.cwd === cwd);
        if (previous?.status === "running") return toTerminalInfo(previous);
        const command = repository.commands.runs.find((run) => run.runId === runId);
        if (command === undefined || command.command === "") {
          return yield* new TerminalCreationFailed({ cwd, message: serverMessages()("terminal.noRunCommand") });
        }

        const session = yield* spawn({
          terminalId: `run-${crypto.randomUUID()}`,
          cwd,
          run: runNameOf(command),
          argv: [...(runShell ?? userShell("-c")), command.command],
          env: placeVariables({ repositoryCwd: repository.cwd, path: cwd, branch: (worktree ?? repository).branch }),
        });
        if (previous !== undefined) yield* terminateSession(previous);
        return toTerminalInfo(session);
      });

      const stop = Effect.fn("TerminalService.stop")(function* (terminalId: string) {
        const session = sessions.get(terminalId);
        if (session === undefined) return yield* new TerminalNotFound({ terminalId });
        if (session.status === "exited") return;
        session.stopped = true;
        yield* Effect.promise(async () => {
          await end(session);
          await session.ended;
        });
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
        // Each run may take seconds to end.
        yield* Effect.forEach(targets, terminateSession, { discard: true, concurrency: "unbounded" });
      });

      const has = (terminalId: string) => Effect.sync(() => sessions.has(terminalId));

      const read: TerminalService["Service"]["read"] = Effect.fn("TerminalService.read")(function* (input) {
        const cwd = normalizeCwd(input.cwd);
        const session = [...sessions.values()].find((s) => s.cwd === cwd && terminalNameOf(s) === input.name);
        if (session === undefined) return yield* new TerminalNotFound({ terminalId: input.name });
        const terminal = toTerminalInfo(session);
        const shown = yield* Effect.promise(() =>
          terminalText(session.history.tail(Infinity), session.size, input.lines),
        );
        return { ...shown, terminal };
      });

      const shells = Effect.sync(
        () =>
          new Map(
            [...sessions.values()]
              .filter(({ status }) => status === "running")
              .map(({ proc, terminalId, cwd, run }) => [proc.pid, { terminalId, cwd, run: run?.name ?? null }]),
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
                attached.size = {
                  cols: clamp(msg.cols, MIN_COLS, MAX_COLS),
                  rows: clamp(msg.rows, MIN_ROWS, MAX_ROWS),
                };
                attached.proc.terminal?.resize(attached.size.cols, attached.size.rows);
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
        run,
        stop,
        close,
        closeByCwd,
        has,
        read,
        shells,
        attach,
        closeAllSockets,
        updates: Stream.unwrap(Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription)),
      });
    }),
  );
}
