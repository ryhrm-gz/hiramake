import { Effect } from "effect";
import type { ProviderUnavailable } from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";
import { findInstalled, readVersion } from "./installed";

/** The Claude Code that the Agent SDK in `package.json` was made for (`claudeCodeVersion` in its own). */
export const SDK_CLAUDE_CODE_VERSION = "2.1.358";

/**
 * The Claude Code that the user installed. The Agent SDK brings one along as well, which hiramake never runs: it is
 * Anthropic's, some 300 MB, and not to be handed out with the app. So every query names the executable.
 */
export interface ClaudeCli {
  readonly find: Effect.Effect<string, ProviderUnavailable>;
  /** `message`, and that Claude Code should be updated if it is older than the SDK expects. */
  explain(message: string): Effect.Effect<string>;
}

export const makeClaudeCli = (command = "claude"): ClaudeCli => {
  const find = findInstalled("claude", command);
  return {
    find,
    // An older one mostly works, so it is no reason to refuse it, only a likely one for a failure.
    explain: (message) =>
      find.pipe(
        Effect.flatMap((executable) => readVersion(executable, 5_000)),
        Effect.map((version) =>
          version !== undefined && Bun.semver.order(version, SDK_CLAUDE_CODE_VERSION) < 0
            ? serverMessages()("cli.claudeOutdated", { message, version, minVersion: SDK_CLAUDE_CODE_VERSION })
            : message,
        ),
        Effect.orElseSucceed(() => message),
      ),
  };
};
