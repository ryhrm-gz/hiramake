import { Effect } from "effect"
import { Command, Query } from "effect/ui"
import { ProviderModelsResponse } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { CommandError, formatApiError } from "./Commands"

export class ProviderModels extends Query.Service<ProviderModels>()("ade/desktop/ProviderModels", {
  success: ProviderModelsResponse,
  error: CommandError,
  staleTime: "5 minutes",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return () =>
        client.listProviderModels({}).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class RefreshProviderModels extends Command.Service<RefreshProviderModels>()(
  "ade/desktop/RefreshProviderModels",
  {
    success: ProviderModelsResponse,
    error: CommandError,
    invalidates: () => [ProviderModels],
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return () =>
        client.refreshProviderModels({}).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}
