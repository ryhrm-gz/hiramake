import { Clock, Context, Duration, Effect, Layer, Semaphore } from "effect";
import type { ResourceProcess, Resources, ResourceTarget } from "@hiramake/protocol";
import { CliAccess } from "../cli/CliAccess";
import { ProviderService } from "../providers/ProviderService";
import { EventStore } from "../store/EventStore";
import { findOwnProcesses, type OwnedProcess } from "./processOwners";
import { openProcessTable, type ProcessSample, type ProcessTable } from "./processTable";
import { resourceNames } from "./resourceNames";
import { TerminalService } from "./TerminalService";

/** The least time to tell the use of the CPU from. Whoever asks sooner gets what was told last. */
const MIN_SPAN = Duration.toNanosUnsafe("500 millis");
/** With nobody asking for this long, what was used since then says nothing of now. */
const MAX_SPAN = Duration.toNanosUnsafe("10 seconds");

/** How long what a tab had started may take to end with it, before it is asked to. */
const LEAVE_AFTER_MS = 1_000;
/** How long a process that was asked to end may take, before it is killed. */
const KILL_AFTER_MS = 3_000;
const CHECK_EVERY_MS = 50;

interface Reading {
  readonly at: bigint;
  readonly samples: ReadonlyMap<number, ProcessSample>;
}

/** How much of one core the process used from `before` to `now`; one that started in between, since then. */
const cpuPercent = ({ pid, usage }: ProcessSample, before: Reading, now: bigint): number => {
  if (usage === null) return 0;
  const earlier = before.samples.get(pid)?.usage;
  const used = usage.cpuNanos - (earlier?.startedAt === usage.startedAt ? earlier.cpuNanos : 0);
  return Math.max(0, (used / Number(now - before.at)) * 100);
};

const startedAt = ({ usage }: ProcessSample): string | null => usage?.startedAt.toString() ?? null;

/** The processes to end for `target`, with all that they have started, but none of the app's own. */
export const targetedProcesses = (
  own: ReadonlyArray<OwnedProcess>,
  target: ResourceTarget,
): ReadonlyArray<ProcessSample> => {
  const isTarget = ({ sample, owner }: OwnedProcess): boolean => {
    switch (target._tag) {
      case "Thread":
        return owner._tag === "Thread" && owner.threadId === target.threadId;
      case "Terminal":
        return owner._tag === "Terminal" && owner.terminalId === target.terminalId;
      case "Processes":
        return target.processes.some(({ pid, startedAt: at }) => pid === sample.pid && at === startedAt(sample));
    }
  };
  const childrenOf = Map.groupBy(own, ({ sample }) => sample.parentPid);
  const found = new Map<number, ProcessSample>();
  const add = (process: OwnedProcess) => {
    const { sample, owner } = process;
    if (owner._tag === "App" || found.has(sample.pid)) return;
    found.set(sample.pid, sample);
    for (const child of childrenOf.get(sample.pid) ?? []) add(child);
  };
  for (const process of own) if (isTarget(process)) add(process);
  return [...found.values()];
};

/** What hiramake and all that runs in it use of the CPU and the memory. Nothing is read while nobody asks. */
export class ResourceMonitor extends Context.Service<
  ResourceMonitor,
  {
    readonly read: Effect.Effect<Resources>;
    /** Ends the target, and answers once it is gone. */
    stop(target: ResourceTarget): Effect.Effect<void>;
  }
>()("hiramake/server/ResourceMonitor") {
  /** `table` is swappable so that tests can say what runs. */
  static readonly layerWith = ({
    table,
    appPid,
    serverPid = process.pid,
  }: {
    readonly table: ProcessTable;
    readonly appPid: number;
    readonly serverPid?: number;
  }) =>
    Layer.effect(
      ResourceMonitor,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const cli = yield* CliAccess;
        const terminals = yield* TerminalService;
        const providers = yield* ProviderService;
        const lock = Semaphore.makeUnsafe(1);
        let last: Reading | null = null;
        let told: ReadonlyArray<ResourceProcess> = [];

        const take = Effect.gen(function* () {
          const at = yield* Clock.currentTimeNanos;
          return { at, samples: new Map(table.list().map((sample) => [sample.pid, sample])) } satisfies Reading;
        });

        const ownOf = Effect.fnUntraced(function* ({ samples }: Reading) {
          return findOwnProcesses({
            table,
            samples: [...samples.values()],
            appPid,
            serverPid,
            shells: yield* terminals.shells,
            callerOf: cli.callerOf,
            workspace: yield* store.workspace,
          });
        });

        const readProcesses = Effect.gen(function* () {
          const now = yield* Clock.currentTimeNanos;
          if (last !== null && now - last.at < MIN_SPAN) return told;
          let before = last;
          if (before === null || now - before.at > MAX_SPAN) {
            before = yield* take;
            yield* Effect.sleep(Duration.nanos(MIN_SPAN));
          }
          const reading = yield* take;
          const own = yield* ownOf(reading);
          const pids = new Set(own.map(({ sample }) => sample.pid));
          last = reading;
          told = own.map(({ sample, command, owner }) => ({
            pid: sample.pid,
            parentPid: pids.has(sample.parentPid) ? sample.parentPid : null,
            startedAt: startedAt(sample),
            name: command.name,
            args: command.args,
            owner,
            usage: sample.usage && {
              cpuPercent: cpuPercent(sample, before, reading.at),
              memoryBytes: sample.usage.memoryBytes,
            },
          }));
          return told;
        }).pipe(Semaphore.withPermits(lock, 1));

        const read = Effect.gen(function* () {
          const processes = yield* readProcesses;
          return { ...resourceNames(yield* store.workspace, processes), processes };
        });

        /** Those of `processes` that still run: not another one that has got the pid of one since. */
        const remaining = (processes: ReadonlyArray<ProcessSample>) => {
          const now = new Map(table.list().map((sample) => [sample.pid, startedAt(sample)]));
          return processes.filter((process) => {
            const at = startedAt(process);
            return at !== null && now.get(process.pid) === at;
          });
        };

        /** Those that are left once all have ended, or after `ms`. */
        const awaitEnd = Effect.fnUntraced(function* (processes: ReadonlyArray<ProcessSample>, ms: number) {
          let left = remaining(processes);
          for (let waited = 0; left.length > 0 && waited < ms; waited += CHECK_EVERY_MS) {
            yield* Effect.sleep(CHECK_EVERY_MS);
            left = remaining(left);
          }
          return left;
        });

        const signal = (processes: ReadonlyArray<ProcessSample>, name: NodeJS.Signals) =>
          Effect.sync(() => {
            for (const { pid } of processes) {
              try {
                process.kill(pid, name);
              } catch {
                // It has ended.
              }
            }
          });

        const stop = Effect.fn("ResourceMonitor.stop")(function* (target: ResourceTarget) {
          // Before the tab ends, as what it leaves behind is not told to be its own any more.
          let left = targetedProcesses(yield* ownOf(yield* take), target);
          if (target._tag === "Thread") yield* providers.stopIfActive(target.threadId);
          if (target._tag === "Terminal") yield* Effect.ignore(terminals.stop(target.terminalId));
          left = target._tag === "Processes" ? remaining(left) : yield* awaitEnd(left, LEAVE_AFTER_MS);
          yield* signal(left, "SIGTERM");
          left = yield* awaitEnd(left, KILL_AFTER_MS);
          yield* signal(left, "SIGKILL");
          yield* awaitEnd(left, LEAVE_AFTER_MS);
          // What was told last still has them.
          last = null;
        });

        return ResourceMonitor.of({ read, stop });
      }),
    );

  /** `appPid` is the menu bar app, which started the server. */
  static readonly layer = ({ appPid }: { readonly appPid: number }) =>
    Layer.unwrap(Effect.sync(() => ResourceMonitor.layerWith({ table: openProcessTable(), appPid })));
}
