import { Clock, Context, Duration, Effect, Layer, Semaphore } from "effect";
import type { ResourceProcess } from "@hiramake/protocol";
import { CliAccess } from "../cli/CliAccess";
import { EventStore } from "../store/EventStore";
import { findOwnProcesses } from "./processOwners";
import { openProcessTable, type ProcessSample, type ProcessTable } from "./processTable";
import { TerminalService } from "./TerminalService";

/** The least time to tell the use of the CPU from. Whoever asks sooner gets what was told last. */
const MIN_SPAN = Duration.toNanosUnsafe("500 millis");
/** With nobody asking for this long, what was used since then says nothing of now. */
const MAX_SPAN = Duration.toNanosUnsafe("10 seconds");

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

/** What hiramake and all that runs in it use of the CPU and the memory. Nothing is read while nobody asks. */
export class ResourceMonitor extends Context.Service<
  ResourceMonitor,
  { readonly read: Effect.Effect<ReadonlyArray<ResourceProcess>> }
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
        const lock = Semaphore.makeUnsafe(1);
        let last: Reading | null = null;
        let told: ReadonlyArray<ResourceProcess> = [];

        const take = Effect.gen(function* () {
          const at = yield* Clock.currentTimeNanos;
          return { at, samples: new Map(table.list().map((sample) => [sample.pid, sample])) } satisfies Reading;
        });

        const read = Effect.gen(function* () {
          const now = yield* Clock.currentTimeNanos;
          if (last !== null && now - last.at < MIN_SPAN) return told;
          let before = last;
          if (before === null || now - before.at > MAX_SPAN) {
            before = yield* take;
            yield* Effect.sleep(Duration.nanos(MIN_SPAN));
          }
          const reading = yield* take;
          const own = findOwnProcesses({
            table,
            samples: [...reading.samples.values()],
            appPid,
            serverPid,
            shells: yield* terminals.shells,
            callerOf: cli.callerOf,
            workspace: yield* store.workspace,
          });
          const pids = new Set(own.map(({ sample }) => sample.pid));
          last = reading;
          told = own.map(({ sample, command, owner }) => ({
            pid: sample.pid,
            parentPid: pids.has(sample.parentPid) ? sample.parentPid : null,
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

        return ResourceMonitor.of({ read });
      }),
    );

  /** `appPid` is the menu bar app, which started the server. */
  static readonly layer = ({ appPid }: { readonly appPid: number }) =>
    Layer.unwrap(Effect.sync(() => ResourceMonitor.layerWith({ table: openProcessTable(), appPid })));
}
