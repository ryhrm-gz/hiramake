import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { FoundThread } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";

/** The threads that a reply of the thread `from` can be forwarded to, the one that last got a reply first. */
export class ForwardTargets extends Query.Service<ForwardTargets>()("hiramake/web/ForwardTargets", {
  args: { from: Schema.String },
  success: Schema.Array(FoundThread),
  error: CommandError,
  // Which one is at work, and which was last, changes all the time.
  staleTime: "1 second",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ from }) =>
        client.searchThreads({ query: { query: "", except: from, writable: "true" } }).pipe(
          Effect.map(({ threads }) => threads),
          orCommandError,
        );
    }),
  );
}
