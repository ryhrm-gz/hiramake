import { Context, Layer } from "effect";
import { type Caller, CLI_ENV } from "@hiramake/protocol/cli";

/** Where the server's MCP server is (`McpHttp.ts`). */
export const MCP_PATH = "/mcp";

/** How an agent reaches an MCP server over HTTP. */
export interface McpAccess {
  readonly url: string;
  readonly authorization: string;
}

/**
 * Lets the agents and terminals that the server starts call it with `hrmk`, and the agents also over MCP. Each gets a
 * token of its own, which only opens the endpoints of `CliApi` and the tools of `McpHttp.ts`: with the server's own
 * token an agent could answer its own requests for approval.
 */
export class CliAccess extends Context.Service<
  CliAccess,
  {
    /** What a process gets on top of the server's own environment, so that `hrmk` in it calls as `caller`. */
    environment(caller: Caller): Readonly<Record<string, string>>;
    /** How the agent of a thread reaches the server's own tools. */
    mcp(threadId: string): McpAccess;
    /** Who was given the token. */
    callerOf(token: string): Caller | undefined;
  }
>()("hiramake/server/CliAccess") {
  /** `bin` is the folder with `hrmk`. */
  static readonly layer = ({ url, bin }: { readonly url: string; readonly bin: string }) =>
    Layer.sync(CliAccess, () => {
      const tokens = new Map<string, string>();
      const callers = new Map<string, Caller>();
      const tokenOf = (caller: Caller): string => {
        const key = caller._tag === "Thread" ? `thread:${caller.threadId}` : `terminal:${caller.cwd}`;
        const known = tokens.get(key);
        if (known !== undefined) return known;
        const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
        tokens.set(key, token);
        callers.set(token, caller);
        return token;
      };
      return CliAccess.of({
        environment: (caller) => ({
          PATH: [bin, process.env.PATH].filter(Boolean).join(":"),
          [CLI_ENV.url]: url,
          [CLI_ENV.token]: tokenOf(caller),
        }),
        mcp: (threadId) => ({
          url: `${url}${MCP_PATH}`,
          authorization: `Bearer ${tokenOf({ _tag: "Thread", threadId })}`,
        }),
        callerOf: (token) => callers.get(token),
      });
    });
}
