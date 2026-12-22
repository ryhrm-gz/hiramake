import { Effect } from "effect";
import { Command, Query } from "effect/ui";
import { ProviderModelsResponse } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";

export class ProviderModels extends Query.Service<ProviderModels>()("hiramake/desktop/ProviderModels", {
  success: ProviderModelsResponse,
  error: CommandError,
  staleTime: "5 minutes",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () =>
        client
          .listProviderModels({})
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class RefreshProviderModels extends Command.Service<RefreshProviderModels>()(
  "hiramake/desktop/RefreshProviderModels",
  {
    success: ProviderModelsResponse,
    error: CommandError,
    invalidates: () => [ProviderModels],
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () =>
        client
          .refreshProviderModels({})
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}
