import { createInterface } from "node:readline";
import { Deferred, Effect, Schema } from "effect";

/*
 * How the menu bar app runs the server as its child (`--managed`): it writes the token as the first line of stdin, and
 * keeps stdin open for as long as the server is to run. The server answers with one line on stdout when it listens: its
 * own URL, and that of the UI's page.
 * The token is not in the environment or the arguments, as agents and terminals inherit the one and anyone can list
 * the other.
 *
 * In development `bun --watch` starts the server anew in the same process, with the same stdin, of which the first line
 * is read by then. So `apps/macos/dev.ts` reads it instead and gives the token as `HIRAMAKE_TOKEN`, which is taken out
 * of what agents and terminals inherit.
 */

/** What the line with the URLs starts with; `apps/macos/Sources/HiramakeCore/ServerProcess.swift` reads it. */
const READY = "HIRAMAKE_READY ";

export class NoTokenGiven extends Schema.TaggedError<NoTokenGiven>()("NoTokenGiven", {
  message: Schema.String,
}) {}

/** The token from stdin, and an effect that ends when the app closes stdin or is gone. */
export const readStart = Effect.gen(function* () {
  const given = process.env.HIRAMAKE_TOKEN;
  delete process.env.HIRAMAKE_TOKEN;
  const token = yield* Deferred.make<string, NoTokenGiven>();
  const closed = yield* Deferred.make<void>();
  const lines = createInterface({ input: process.stdin });
  lines.once("line", (line) => Deferred.doneUnsafe(token, Effect.succeed(line)));
  lines.once("close", () => {
    Deferred.doneUnsafe(token, Effect.fail(new NoTokenGiven({ message: "stdin ended before the token came" })));
    Deferred.doneUnsafe(closed, Effect.void);
  });
  return { token: given ?? (yield* Deferred.await(token)), closed: Deferred.await(closed) };
});

export const reportReady = (url: string, uiUrl: string) =>
  Effect.sync(() => process.stdout.write(`${READY}${url} ${uiUrl}\n`));
