import { Effect } from "effect";
import { Command, Query } from "effect/ui";
import { ProviderModelsResponse } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";

export class ProviderModels extends Query.Service<ProviderModels>()("hiramake/ui/ProviderModels", {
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

/** Reads the models again: the user may have had the server ask the agents anew, in the app's settings. */
export class RefreshProviderModels extends Command.Service<RefreshProviderModels>()(
  "hiramake/ui/RefreshProviderModels",
  {
    invalidates: () => [ProviderModels],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}
