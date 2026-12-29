import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { ProviderKind, ProviderModelsResponse, ProviderUsage } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";

export class ProviderModels extends Query.Service<ProviderModels>()("hiramake/web/ProviderModels", {
  success: ProviderModelsResponse,
  error: CommandError,
  staleTime: "5 minutes",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () => client.listProviderModels({}).pipe(orCommandError);
    }),
  );
}

/** What is used of the user's plan with an agent. The server decides how often the agent itself is asked. */
export class LiveUsage extends Query.Service<LiveUsage>()("hiramake/web/LiveUsage", {
  args: { provider: ProviderKind },
  success: ProviderUsage,
  error: CommandError,
  staleTime: "30 seconds",
  refetchInterval: "1 minute",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ provider }) => client.getProviderUsage({ params: { provider } }).pipe(orCommandError);
    }),
  );
}

/** Reads the models again: the user may have had the server ask the agents anew, in the app's settings. */
export class RefreshProviderModels extends Command.Service<RefreshProviderModels>()(
  "hiramake/web/RefreshProviderModels",
  {
    invalidates: () => [ProviderModels],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}
