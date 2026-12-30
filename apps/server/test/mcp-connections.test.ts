import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, type McpApp } from "@hiramake/protocol";
import { CliApi } from "@hiramake/protocol/cli";
import { CliAccess } from "../src/cli/CliAccess";
import { testServer } from "./server";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-connections-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A home of its own, with the settings of each app, and commands that note what they are called with. */
const makeHome = () => {
  const home = mkdtempSync(join(root, "home-"));
  const file = (path: string, text: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), text);
    return join(home, path);
  };
  const command = (name: string, script: string) => {
    const path = file(`bin/${name}`, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  };
  const calls = join(home, "calls");
  mkdirSync(join(home, "Applications/Claude.app"), { recursive: true });
  return {
    home,
    file,
    command,
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []),
    options: {
      home,
      stateDir: home,
      applications: [join(home, "Applications")],
      bin: "/Apps/my hiramake/bin",
      commands: {
        claude: command("claude", `echo "claude $*" >> "${calls}"`),
        codex: command("codex", `echo "no way" >&2; exit 3`),
        cursor: command("cursor-agent", ""),
      },
    },
  };
};

const run = <A, E>(mcp: ReturnType<typeof makeHome>["options"], effect: Effect.Effect<A, E, any>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(testServer({ mcp }))) as Effect.Effect<A, E>);

const own = (app: McpApp) => ({ command: "/Apps/my hiramake/bin/hrmk", args: ["mcp", "--app", app] });
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

test("the apps that are installed are listed, with the command for any other", async () => {
  const { home, options, file } = makeHome();
  file(".claude.json", JSON.stringify({ mcpServers: { hiramake: own("claude-code") } }));
  // One of a hiramake that was somewhere else.
  file(".codex/config.toml", '[mcp_servers.hiramake]\ncommand = "/old/hrmk"\nargs = ["mcp", "--app", "codex"]\n');
  await run(
    options,
    Effect.gen(function* () {
      const api = yield* HttpApiClient.make(Api);
      const { apps, command } = yield* api.getMcpConnections();
      expect(apps.map(({ app, connected }) => [app, connected])).toEqual([
        ["claude-code", true],
        ["codex", false],
        ["cursor", false],
        ["claude-desktop", false],
      ]);
      expect(command).toBe("'/Apps/my hiramake/bin/hrmk' mcp");
    }),
  );
  await run(
    { ...options, applications: [], commands: { claude: "no-app", codex: "no-app", cursor: "no-app" } },
    Effect.gen(function* () {
      expect((yield* (yield* HttpApiClient.make(Api)).getMcpConnections()).apps).toEqual([]);
    }),
  );
  expect(existsSync(join(home, "mcp-access.json"))).toBe(false);
});

test("an app whose settings are a file keeps all else in it, also where the file is a link", async () => {
  const { home, options, file } = makeHome();
  const others = { theme: "dark", mcpServers: { other: { command: "x" } } };
  const real = file("dotfiles/mcp.json", JSON.stringify(others));
  chmodSync(real, 0o640);
  mkdirSync(join(home, ".cursor"));
  symlinkSync(real, join(home, ".cursor/mcp.json"));
  const desktop = join(home, "Library/Application Support/Claude/claude_desktop_config.json");
  await run(
    options,
    Effect.gen(function* () {
      const api = yield* HttpApiClient.make(Api);
      const set = (app: McpApp, connected: boolean) =>
        api.setMcpConnection({ params: { app }, payload: { connected } });
      const { apps } = yield* set("cursor", true);
      expect(apps.find(({ app }) => app === "cursor")?.connected).toBe(true);
      expect(json(real)).toEqual({ ...others, mcpServers: { ...others.mcpServers, hiramake: own("cursor") } });
      expect(lstatSync(join(home, ".cursor/mcp.json")).isSymbolicLink()).toBe(true);
      expect(statSync(real).mode & 0o777).toBe(0o640);
      yield* set("cursor", false);
      expect(json(real)).toEqual(others);

      yield* set("claude-desktop", true);
      expect(json(desktop)).toEqual({ mcpServers: { hiramake: own("claude-desktop") } });

      // What can't be read is not written over.
      writeFileSync(real, "{ // mine\n}");
      expect((yield* Effect.flip(set("cursor", true)) as any).message).toContain("mcp.json");
      expect(readFileSync(real, "utf8")).toBe("{ // mine\n}");
    }),
  );
});

test("an app with a command for it is changed by that, and what the command says is told", async () => {
  const { options, file, calls } = makeHome();
  const settings = file(".claude.json", JSON.stringify({ mcpServers: { hiramake: { command: "/old/hrmk" } } }));
  await run(
    options,
    Effect.gen(function* () {
      const api = yield* HttpApiClient.make(Api);
      const set = (app: McpApp, connected: boolean) =>
        api.setMcpConnection({ params: { app }, payload: { connected } });
      yield* set("claude-code", true);
      expect(calls()).toEqual([
        "claude mcp remove --scope user hiramake",
        "claude mcp add --scope user hiramake -- /Apps/my hiramake/bin/hrmk mcp --app claude-code",
      ]);
      // There already.
      writeFileSync(settings, JSON.stringify({ mcpServers: { hiramake: own("claude-code") } }));
      yield* set("claude-code", true);
      expect(calls()).toHaveLength(2);
      yield* set("claude-code", false);
      expect(calls().at(-1)).toBe("claude mcp remove --scope user hiramake");
      const failed = yield* Effect.flip(set("codex", true));
      expect(failed).toMatchObject({ _tag: "McpConnectionFailed", message: "no way" });
      yield* set("codex", false);
    }),
  );
});

test("the token is in a file for the user only while the server runs, and the last use outlives it", async () => {
  const { home, options, file } = makeHome();
  chmodSync(file("mcp-access.json", "left over"), 0o644);
  const access = join(home, "mcp-access.json");
  const lastUsed = Effect.gen(function* () {
    const { apps } = yield* (yield* HttpApiClient.make(Api)).getMcpConnections();
    return apps.filter(({ lastUsedAt }) => lastUsedAt !== null).map(({ app }) => app);
  });
  await run(
    options,
    Effect.gen(function* () {
      const { app } = yield* CliAccess;
      expect(json(access)).toEqual({ ...app, scheme: "hiramake" });
      expect(statSync(access).mode & 0o777).toBe(0o600);
      expect(yield* lastUsed).toEqual([]);
      const cli = yield* HttpApiClient.make(CliApi, {
        transformClient: HttpClient.mapRequest((request) =>
          request.pipe(HttpClientRequest.bearerToken(app.token), HttpClientRequest.setHeader("hrmk-app", "codex")),
        ),
      });
      yield* cli.listRepositories();
      expect(yield* lastUsed).toEqual(["codex"]);
    }),
  );
  expect(existsSync(access)).toBe(false);
  expect(await run(options, lastUsed)).toEqual(["codex"]);
});
