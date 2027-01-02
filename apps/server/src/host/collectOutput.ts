import { Effect, Stream } from "effect";
import type { ChildProcess, ChildProcessSpawner } from "effect/process";

export interface CommandOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

type Spawner = ChildProcessSpawner.ChildProcessSpawner["Service"];

/** Runs `command` to its end. A non-zero exit is a result, not a failure. */
export const collectOutput = Effect.fnUntraced(function* (spawner: Spawner, command: ChildProcess.Command) {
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

/** The same where the output is a file's content, which may be no text, or none in UTF-8. */
export const collectBytes = Effect.fnUntraced(function* (spawner: Spawner, command: ChildProcess.Command) {
  const handle = yield* spawner.spawn(command);
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [Stream.mkUint8Array(handle.stdout), Stream.mkString(Stream.decodeText(handle.stderr)), handle.exitCode],
    { concurrency: "unbounded" },
  );
  return { exitCode: Number(exitCode), stdout, stderr };
}, Effect.scoped);
