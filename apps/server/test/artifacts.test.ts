import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Effect } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api } from "@hiramake/protocol";
import { CLI_ENV } from "@hiramake/protocol/cli";
import { CliAccess, MCP_PATH } from "../src/cli/CliAccess";
import { testServer } from "./server";

/** A Claude that says nothing, and keeps the options it was started with. */
const makeClaude = () => {
  const started: Array<any> = [];
  const queryFn = (({ prompt, options }: any) => {
    started.push(options);
    const gen = (async function* () {
      for await (const _ of prompt as AsyncIterable<SDKUserMessage>) yield* [];
    })();
    return Object.assign(gen, { interrupt: async () => {}, close: () => void gen.return(undefined) });
  }) as unknown as typeof query;
  return { started, queryFn };
};

/** An MCP client as the agents have one: the answer to `method`, by the older protocol, which has sessions. */
const connect = async (url: string, authorization: string) => {
  let id = 0;
  let session: Record<string, string> = {};
  const post = async (body: object) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authorization,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        ...session,
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    const sessionId = response.headers.get("mcp-session-id");
    if (sessionId !== null) session = { "Mcp-Session-Id": sessionId };
    const text = await response.text();
    const json = text.startsWith("{") ? text : (/^data: (\{.*)$/m.exec(text)?.[1] ?? "null");
    return { status: response.status, body: JSON.parse(json) };
  };
  const ask = (method: string, params: object = {}) => post({ id: ++id, method, params });
  const initialized = await ask("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  if (initialized.status === 200) await post({ method: "notifications/initialized" });
  const show = async (html: string) => {
    const { result } = (await ask("tools/call", { name: "show_artifact", arguments: { title: "Chart", html } })).body;
    const contentOf = (type: string) => result.content.find((block: any) => block.type === type);
    return { text: contentOf("text").text as string, image: contentOf("image"), isError: result.isError === true };
  };
  return { status: initialized.status, ask, show };
};

const idIn = (text: string) => /::artifact\{id="([^"]+)"\}/.exec(text)?.[1];

const run = <A>(
  use: (server: {
    readonly base: string;
    readonly access: CliAccess["Service"];
    readonly client: any;
    readonly threadId: string;
  }) => Promise<A>,
) => {
  const claude = makeClaude();
  return Effect.gen(function* () {
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const client = yield* HttpApiClient.make(Api);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: tmpdir() } });
    const access = yield* CliAccess;
    const deleteThread = () => Effect.runPromise(client.deleteThread({ params: { threadId } }));
    return yield* Effect.promise(() =>
      use({ base, access, client: { deleteThread, started: claude.started }, threadId }),
    );
  }).pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn })), Effect.runPromise);
};

test(
  "an agent shows a page, which is served as one that reaches nothing and goes away with its thread",
  () =>
    run(async ({ base, access, client, threadId }) => {
      const agent = await connect(`${base}${MCP_PATH}`, access.mcp(threadId).authorization);
      const { tools } = (await agent.ask("tools/list")).body.result;
      expect(tools).toMatchObject([
        {
          name: "show_artifact",
          annotations: { readOnlyHint: true, destructiveHint: false },
          inputSchema: { required: ["title", "html"] },
        },
      ]);

      const { text, image, isError } = await agent.show("<!doctype html><html><body><p>Hello</p></body></html>");
      expect(isError).toBe(false);
      expect(text).toStartWith("The page is ready");
      expect(image.mimeType).toBe("image/jpeg");
      expect([...Buffer.from(image.data, "base64").subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
      const url = `${base}/artifacts/${idIn(text)}`;
      const served = await fetch(url);
      expect(served.status).toBe(200);
      expect(served.headers.get("content-type")).toStartWith("text/html");
      const policy = served.headers.get("content-security-policy")!;
      expect(policy).toStartWith("sandbox allow-scripts; default-src 'none'; ");
      expect(policy).not.toContain("allow-same-origin");
      expect(policy).not.toContain("http");
      const page = await served.text();
      expect(page).toStartWith("<!doctype html>");
      expect(page).toContain("<p>Hello</p>");
      // The colors that the tool's description names.
      for (const { description } of tools) {
        for (const [name] of description.matchAll(/--(?:color|font)-[\w-]+/g)) expect(page).toContain(`${name}:`);
      }
      expect(page).not.toContain("@theme");

      await client.deleteThread();
      const gone = await fetch(url);
      expect(gone.status).toBe(404);
      expect(gone.headers.get("content-security-policy")).toBe(policy);
    }),
  20_000,
);

test(
  "a page that would grow without end or is far too long is refused, with the reason",
  () =>
    run(async ({ base, access, threadId }) => {
      const agent = await connect(`${base}${MCP_PATH}`, access.mcp(threadId).authorization);
      for (const size of ["100vh", "50.5DVH", "min(10px,3vmin)"]) {
        const { text, isError } = await agent.show(`<div style="height:${size}"></div>`);
        expect(isError).toBe(true);
        expect(text).toContain("viewport's height");
      }
      const long = await agent.show("x".repeat(1_000_001));
      expect(long.isError).toBe(true);
      expect(long.text).toContain("too long");
      expect((await agent.show('<div style="width:50vw">v1h</div>')).isError).toBe(false);
    }),
  20_000,
);

test(
  "an agent learns what is wrong with its page, by the line it wrote",
  () =>
    run(async ({ base, access, threadId }) => {
      const agent = await connect(`${base}${MCP_PATH}`, access.mcp(threadId).authorization);

      const broken = await agent.show("<p>Hi</p>\n<script>\nlet a = 1;\nmissing.thing;\n</script>");
      expect(broken.isError).toBe(false);
      expect(broken.text).toStartWith("The page has problems:\n- ");
      expect(broken.text).toContain("missing");
      expect(broken.text).toContain("(line 4)");
      expect(broken.image).toBeDefined();
      expect(idIn(broken.text)).toBeDefined();

      const unreadable = await agent.show('<p>Hi</p>\n<script type="module">\nconst a = 1;\nconst b = <b>;\n</script>');
      expect(unreadable.text).toStartWith("The page has problems:\n- SyntaxError");
      expect(unreadable.text).toContain("(line 4)");
    }),
  20_000,
);

test(
  "a page that never comes to rest is not shown, as it would freeze the app",
  () =>
    run(async ({ base, access, threadId }) => {
      const agent = await connect(`${base}${MCP_PATH}`, access.mcp(threadId).authorization);
      const { text, isError } = await agent.show("<script>while (true) {}</script>");
      expect(isError).toBe(true);
      expect(text).toContain("endless loop");
      expect(idIn(text)).toBeUndefined();
      // The next one has a view of its own.
      expect((await agent.show("<p>Hi</p>")).text).toStartWith("The page is ready");
    }),
  20_000,
);

test("only an agent of a thread can show a page", () =>
  run(async ({ base, access }) => {
    expect((await connect(`${base}${MCP_PATH}`, "Bearer other")).status).toBe(401);
    const token = access.environment({ _tag: "Terminal", cwd: "/tmp" })[CLI_ENV.token];
    const terminal = await connect(`${base}${MCP_PATH}`, `Bearer ${token}`);
    expect(terminal.status).toBe(200);
    expect(await terminal.show("<p>Hi</p>")).toMatchObject({ isError: true });
  }));

test("Claude has the tool from the start, and does not have to ask for it", () =>
  run(async ({ access, client, threadId }) => {
    const { url, authorization } = access.mcp(threadId);
    expect(client.started[0]).toMatchObject({
      mcpServers: { hiramake: { type: "http", url, headers: { Authorization: authorization }, alwaysLoad: true } },
      allowedTools: ["mcp__hiramake__show_artifact"],
    });
  }));
