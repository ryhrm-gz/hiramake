/**
 * The processes of this Mac, by the calls that `ps` and the Activity Monitor use. A read of all of them takes some
 * milliseconds, where `ps` would be a process of its own each time and would not tell all that is needed here.
 */
import { dlopen, ptr } from "bun:ffi";
import { basename } from "node:path";
import { CLI_ENV } from "@hiramake/protocol/cli";

export interface ProcessSample {
  readonly pid: number;
  readonly parentPid: number;
  /** The first 16 bytes of its name. */
  readonly shortName: string;
  /** Null where the system does not tell, as for a process of another user. */
  readonly usage: {
    readonly cpuNanos: number;
    readonly memoryBytes: number;
    /** With the pid it names one process: a pid is used again. */
    readonly startedAt: bigint;
  } | null;
}

export interface ProcessCommand {
  readonly name: string;
  readonly args: string;
  /** The token for `hrmk` it was started with. The system keeps the environment of its own programs, as zsh, to itself. */
  readonly token: string | null;
}

export interface ProcessTable {
  readonly list: () => ReadonlyArray<ProcessSample>;
  readonly commandOf: (sample: ProcessSample) => ProcessCommand;
  readonly cwdOf: (pid: number) => string | null;
  /**
   * The app that the system holds responsible for the process, which stays the same when what started it is gone. So it
   * is for the processes that WebKit runs for an app.
   */
  readonly responsibleFor: (pid: number) => number;
}

/** How much of a process's arguments to tell: an agent has whole prompts in them. */
const MAX_ARGS_CHARS = 300;

// From <sys/proc_info.h>, <sys/resource.h> and <sys/sysctl.h>.
const PROC_PIDT_SHORTBSDINFO = 13;
const SHORTBSDINFO = { size: 64, ppid: 4, comm: 16, commSize: 16 };
const PROC_PIDVNODEPATHINFO = 9;
const VNODEPATHINFO = { size: 2352, cwd: 152, cwdSize: 1024 };
const RUSAGE_INFO_V0 = 0;
const RUSAGE = { userTime: 16, systemTime: 24, footprint: 72, startedAt: 80 };
const CTL_KERN = 1;
const KERN_PROCARGS2 = 49;
/** `kern.argmax`, the most there is of arguments and environment. */
const ARG_MAX = 1024 * 1024;
const PATH_MAX = 4096;
/** Far more than a Mac runs at once. */
const MAX_PROCESSES = 32 * 1024;

const decoder = new TextDecoder();

/** The text at `start`, up to its NUL. */
const textAt = (bytes: Uint8Array, start: number, end: number): string => {
  const nul = bytes.subarray(start, end).indexOf(0);
  return decoder.decode(bytes.subarray(start, nul < 0 ? end : start + nul));
};

/** What `KERN_PROCARGS2` gives: how many arguments, the path of the program, its arguments and its environment. */
export const parseProcessArgs = (bytes: Uint8Array): { args: ReadonlyArray<string>; env: ReadonlyArray<string> } => {
  if (bytes.byteLength < 4) return { args: [], env: [] };
  const count = new DataView(bytes.buffer, bytes.byteOffset).getInt32(0, true);
  let at = bytes.indexOf(0, 4);
  // The path is filled up with NULs.
  while (at >= 0 && at < bytes.length && bytes[at] === 0) at++;
  const texts: Array<string> = [];
  while (at >= 0 && at < bytes.length) {
    const nul = bytes.indexOf(0, at);
    const end = nul < 0 ? bytes.length : nul;
    // An argument can be empty; after them, that is the end.
    if (end === at && texts.length >= count) break;
    texts.push(decoder.decode(bytes.subarray(at, end)));
    at = end + 1;
  }
  return { args: texts.slice(0, count), env: texts.slice(count) };
};

/** What a process is called: its program, or what it was called by where that has only a version for a name. */
export const processName = (path: string, args: ReadonlyArray<string>, shortName: string): string => {
  const program = basename(path) || shortName;
  if (!/^\d+(\.\d+)+/.test(program)) return program;
  return basename(args[0] ?? "") || program;
};

export const openProcessTable = (): ProcessTable => {
  const { symbols: system } = dlopen("/usr/lib/libSystem.B.dylib", {
    proc_listallpids: { args: ["ptr", "i32"], returns: "i32" },
    proc_pidinfo: { args: ["i32", "i32", "u64", "ptr", "i32"], returns: "i32" },
    proc_pid_rusage: { args: ["i32", "i32", "ptr"], returns: "i32" },
    proc_pidpath: { args: ["i32", "ptr", "u32"], returns: "i32" },
    responsibility_get_pid_responsible_for_pid: { args: ["i32"], returns: "i32" },
    mach_timebase_info: { args: ["ptr"], returns: "i32" },
    sysctl: { args: ["ptr", "u32", "ptr", "ptr", "ptr", "u64"], returns: "i32" },
  });
  const timebase = new Uint32Array(2);
  system.mach_timebase_info(ptr(timebase));
  const nanosPerTick = timebase[0]! / timebase[1]!;

  const pids = new Int32Array(MAX_PROCESSES);
  const bytes = new Uint8Array(ARG_MAX);
  const view = new DataView(bytes.buffer);
  const size = new BigUint64Array(1);

  const usageOf = (pid: number): ProcessSample["usage"] => {
    if (system.proc_pid_rusage(pid, RUSAGE_INFO_V0, ptr(bytes)) !== 0) return null;
    const ticks = view.getBigUint64(RUSAGE.userTime, true) + view.getBigUint64(RUSAGE.systemTime, true);
    return {
      cpuNanos: Number(ticks) * nanosPerTick,
      memoryBytes: Number(view.getBigUint64(RUSAGE.footprint, true)),
      startedAt: view.getBigUint64(RUSAGE.startedAt, true),
    };
  };

  return {
    list: () => {
      const count = system.proc_listallpids(ptr(pids), pids.byteLength);
      return Array.from(pids.subarray(0, Math.max(0, count))).flatMap((pid) => {
        const { size, ppid, comm, commSize } = SHORTBSDINFO;
        // It may have ended by now.
        if (system.proc_pidinfo(pid, PROC_PIDT_SHORTBSDINFO, 0, ptr(bytes), size) < size) return [];
        const parentPid = view.getUint32(ppid, true);
        const shortName = textAt(bytes, comm, comm + commSize);
        return [{ pid, parentPid, shortName, usage: usageOf(pid) }];
      });
    },
    commandOf: ({ pid, shortName }) => {
      const length = system.proc_pidpath(pid, ptr(bytes), PATH_MAX);
      const path = decoder.decode(bytes.subarray(0, Math.max(0, length)));
      size[0] = BigInt(bytes.byteLength);
      const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, pid]);
      const read = system.sysctl(ptr(mib), mib.length, ptr(bytes), ptr(size), null, 0) === 0;
      const { args, env } = parseProcessArgs(bytes.subarray(0, read ? Number(size[0]) : 0));
      const prefix = `${CLI_ENV.token}=`;
      return {
        name: processName(path, args, shortName),
        args: args.slice(1).join(" ").replace(/\s+/g, " ").trim().slice(0, MAX_ARGS_CHARS),
        token: env.find((entry) => entry.startsWith(prefix))?.slice(prefix.length) ?? null,
      };
    },
    cwdOf: (pid) => {
      const { size, cwd, cwdSize } = VNODEPATHINFO;
      if (system.proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, ptr(bytes), size) < size) return null;
      return textAt(bytes, cwd, cwd + cwdSize) || null;
    },
    responsibleFor: (pid) => system.responsibility_get_pid_responsible_for_pid(pid),
  };
};
