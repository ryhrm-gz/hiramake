import { Effect } from "effect";
import { Command, Query } from "effect/ui";
import { ProviderCatalogEntry, ProviderKind, ProviderUsage } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, orCommandError } from "./Commands";

/** The models of one agent: each is asked by itself, as one that is slow or hangs would keep back those of the others. */
export class ProviderModels extends Query.Service<ProviderModels>()("hiramake/web/ProviderModels", {
  args: { provider: ProviderKind },
  success: ProviderCatalogEntry,
  error: CommandError,
  staleTime: "5 minutes",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ provider }) => client.getProviderModels({ params: { provider } }).pipe(orCommandError);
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
