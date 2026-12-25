import { Effect, Stream } from "effect";
import type { ChildProcess, ChildProcessSpawner } from "effect/process";

export interface CommandOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs `command` to its end. A non-zero exit is a result, not a failure. */
export const collectOutput = Effect.fnUntraced(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  command: ChildProcess.Command,
) {
  const handle = yield* spawner.spawn(command);
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      Stream.mkString(Stream.decodeText(handle.stdout)),
      Stream.mkString(Stream.decodeText(handle.stderr)),
      handle.exitCode,
    ],
    { concurrency: "unbounded" },
  );
  return { exitCode: Number(exitCode), stdout, stderr } satisfies CommandOutput;
}, Effect.scoped);
