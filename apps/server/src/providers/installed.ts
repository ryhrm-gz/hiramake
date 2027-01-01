import { Effect } from "effect";
import { type ProviderKind, ProviderUnavailable } from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";

/** What the commands of the agents are called. */
export const CLI_NAMES: Readonly<Record<ProviderKind, string>> = {
  claude: "Claude Code",
  antigravity: "Antigravity CLI",
  grok: "Grok CLI",
};

/**
 * Where the command of an agent is that the user installed. The agents are not part of hiramake, which only runs
 * them. Looked up each time, so that installing one needs no restart.
 */
export const findInstalled = (provider: ProviderKind, command: string) =>
  Effect.suspend(() => {
    const path = Bun.which(command);
    return path !== null
      ? Effect.succeed(path)
      : Effect.fail(
          new ProviderUnavailable({
            provider,
            message: serverMessages()("cli.notFound", { name: CLI_NAMES[provider], command }),
          }),
        );
  });

/** The version that an agent's command gives, unless it takes longer than `timeout` milliseconds. */
export const readVersion = (executable: string, timeout: number) =>
  Effect.tryPromise(async () => {
    const proc = Bun.spawn([executable, "--version"], {
      env: process.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout,
    });
    // Some say their name first.
    return /^(?:\w+ )?(\d+\.\d+\.\d+)/.exec(await new Response(proc.stdout).text())?.[1];
  }).pipe(Effect.orElseSucceed(() => undefined));
