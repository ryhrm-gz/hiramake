import { Effect } from "effect";
import { type ProviderKind, ProviderUnavailable } from "@hiramake/protocol";

/**
 * Where the command of an agent is that the user installed. The agents are not part of hiramake, which only runs
 * them. Looked up each time, so that installing one needs no restart.
 */
export const findInstalled = (provider: ProviderKind, name: string, command: string) =>
  Effect.suspend(() => {
    const path = Bun.which(command);
    return path !== null
      ? Effect.succeed(path)
      : Effect.fail(
          new ProviderUnavailable({
            provider,
            message: `${name} が見つかりません（${command}）。インストールしてから、もう一度お試しください`,
          }),
        );
  });
