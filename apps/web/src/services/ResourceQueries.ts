import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { ResourceProcess } from "@hiramake/protocol";
import { CommandError, orCommandError } from "./Commands";
import { HiramakeClient } from "./HiramakeClient";

/** The processes of hiramake and of what runs in it, read again and again while they are shown. */
export class LiveResources extends Query.Service<LiveResources>()("hiramake/web/LiveResources", {
  success: Schema.Array(ResourceProcess),
  error: CommandError,
  staleTime: 0,
  refetchInterval: "2 seconds",
  // Numbers from a while ago would pass for those of now.
  idleTimeToLive: "5 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () =>
        client.getResources().pipe(
          Effect.map(({ processes }) => processes),
          orCommandError,
        );
    }),
  );
}
