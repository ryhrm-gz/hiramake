import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";

/** Where the server listens, and what it asks of every request. */
export interface ServerConnection {
  readonly url: string;
  readonly token: string;
}

export interface ServerProcess {
  /** Resolves when the server listens. Rejects if it ends before that, with the end of what it printed. */
  readonly connection: Promise<ServerConnection>;
  /** Resolves when the process is gone, for whatever reason. */
  readonly exited: Promise<void>;
  /** Lets the server end its threads and terminals, and resolves when it is gone. */
  stop(): Promise<void>;
}

export interface ServerCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: NodeJS.ProcessEnv;
}

/** What the line with the server's URL starts with (`apps/server/src/ManagedStart.ts`). */
const READY = "HIRAMAKE_READY ";
/** How long a server may take to end its threads before it is killed, with everything it started. */
const STOP_TIMEOUT_MS = 10_000;
/** How much of the output to show when the server does not start. */
const KEPT_LINES = 15;

const kill = (child: ChildProcess) => {
  if (child.pid === undefined) return;
  try {
    // The whole process group, which the server leads (`detached`).
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // It has just ended by itself.
  }
};

/**
 * Starts the server as a child with a new token, given on stdin. The server ends when stdin closes, so it never
 * outlives the app, not even one that crashed.
 */
export const startServer = ({ command, args, env = process.env }: ServerCommand): ServerProcess => {
  const token = randomBytes(32).toString("hex");
  const child = spawn(command, [...args], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
    // A group of its own: Ctrl+C in the terminal the app was started from is for the app, which then stops the server.
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  // Writing to a server that is already gone; `exited` tells of it.
  child.stdin.on("error", () => {});
  child.stdin.write(`${token}\n`);

  const output: Array<string> = [];
  const keep = (line: string) => {
    output.push(line);
    if (output.length > KEPT_LINES) output.shift();
  };

  const exited = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
    child.once("error", () => resolve());
  });

  const connection = new Promise<ServerConnection>((resolve, reject) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.startsWith(READY)) return resolve({ url: line.slice(READY.length), token });
      keep(line);
      console.log(line);
    });
    createInterface({ input: child.stderr }).on("line", (line) => {
      keep(line);
      console.error(line);
    });
    child.once("error", reject);
    child.once("close", (code) => reject(new Error([`exit code ${code}`, ...output].join("\n"))));
  });
  // Whoever waits for it sees the failure; without anyone it must not end the app.
  connection.catch(() => {});

  return {
    connection,
    exited,
    stop: async () => {
      child.stdin.end();
      const timeout = setTimeout(() => kill(child), STOP_TIMEOUT_MS);
      await exited;
      clearTimeout(timeout);
    },
  };
};
