import { Effect, Schema } from "effect"
import { Query } from "effect/ui"
import { AdeClient } from "./AdeClient"

export class ServerUnreachable extends Schema.TaggedError<ServerUnreachable>()("ServerUnreachable", {}) {}

export class ServerHealth extends Query.Service<ServerHealth>()("ade/desktop/ServerHealth", {
  success: Schema.Literal("ok"),
  error: ServerUnreachable,
  staleTime: "5 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return () =>
        client.health().pipe(
          Effect.as("ok" as const),
          Effect.mapError(() => new ServerUnreachable()),
        )
    }),
  )
}
