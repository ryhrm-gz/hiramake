import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, type Layer, Schedule, type Scope } from "effect";
import { HttpApiClient } from "effect/http-api";
import { Api, type ProviderKind } from "@hiramake/protocol";
import { lastLines } from "../src/providers/AgentCliService";
import { testServer } from "./server";

const dir = mkdtempSync(join(tmpdir(), "hiramake-agent-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A command that has its version in a file, and runs `update` for `update`. */
const fakeCli = (name: string, version: string, update: string) => {
  const path = join(dir, name);
  writeFileSync(`${path}.version`, version);
  const script = `#!/bin/sh\nV="$0.version"\ncase "$1" in --version) cat "$V";; update) ${update};; esac\n`;
  writeFileSync(path, script, { mode: 0o755 });
  return path;
};

const run = <A, E>(
  agentClis: Partial<Record<ProviderKind, string>>,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof testServer>> | Scope.Scope>,
  fetchLatestCli?: (provider: ProviderKind) => Effect.Effect<string | null>,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(testServer({ agentClis, ...(fetchLatestCli !== undefined ? { fetchLatestCli } : {}) })),
    Effect.runPromise,
  );

test("tells the versions of the agents that are installed, and updates one with its own command", async () => {
  const claude = fakeCli("claude", "2.0.9 (Claude Code)", `echo '2.1.0 (Claude Code)' > "$V"; echo Updated`);
  const antigravity = fakeCli("agy", "1.6.4", "echo 'Already up to date.' >&2");
  const grok = fakeCli("grok", "grok 2.0.31 (6601fc1d2a9d, public 1.0.122) [unified]", "true");
  await run(
    { claude, antigravity, grok },
    Effect.gen(function* () {
      const { listAgentClis, updateAgentCli } = yield* HttpApiClient.make(Api);
      expect((yield* listAgentClis()).clis).toEqual([
        { provider: "claude", version: "2.0.9", availableUpdate: "2.1.0", error: null },
        { provider: "antigravity", version: "1.6.4", availableUpdate: null, error: null },
        { provider: "grok", version: "2.0.31", availableUpdate: null, error: null },
      ]);
      expect(yield* updateAgentCli({ params: { provider: "claude" } })).toEqual({
        from: "2.0.9",
        cli: { provider: "claude", version: "2.1.0", availableUpdate: null, error: null },
        output: "Updated",
      });
      expect(yield* updateAgentCli({ params: { provider: "antigravity" } })).toEqual({
        from: "1.6.4",
        cli: { provider: "antigravity", version: "1.6.4", availableUpdate: null, error: null },
        output: "Already up to date.",
      });
    }),
    (provider) => Effect.succeed({ claude: "2.1.0", antigravity: "1.6.4", grok: "2.0.31" }[provider]),
  );
});

test("caches latest version checks and skips uninstalled CLIs", async () => {
  const claude = fakeCli("claude-cached", "2.0.9", "true");
  const calls: string[] = [];
  await run(
    { claude },
    Effect.gen(function* () {
      const { listAgentClis } = yield* HttpApiClient.make(Api);
      expect((yield* listAgentClis()).clis).toEqual([
        { provider: "claude", version: "2.0.9", availableUpdate: "2.1.4", error: null },
        {
          provider: "antigravity",
          version: null,
          availableUpdate: null,
          error: expect.stringContaining("Antigravity CLI was not found"),
        },
        {
          provider: "grok",
          version: null,
          availableUpdate: null,
          error: expect.stringContaining("Grok CLI was not found"),
        },
      ]);
      yield* listAgentClis();
      expect(calls).toEqual(["claude"]);
    }),
    (provider) =>
      Effect.sync(() => {
        calls.push(provider);
        return "2.1.4";
      }),
  );
});

test("says why an agent has no version or could not be updated", async () => {
  const claude = fakeCli("broken", "?", "echo 'No write permission'; exit 1");
  await run(
    { claude },
    Effect.gen(function* () {
      const { listAgentClis, updateAgentCli } = yield* HttpApiClient.make(Api);
      expect((yield* listAgentClis()).clis).toEqual([
        { provider: "claude", version: null, availableUpdate: null, error: "Could not determine version" },
        {
          provider: "antigravity",
          version: null,
          availableUpdate: null,
          error: expect.stringContaining("Antigravity CLI was not found"),
        },
        {
          provider: "grok",
          version: null,
          availableUpdate: null,
          error: expect.stringContaining("Grok CLI was not found"),
        },
      ]);
      expect(yield* Effect.flip(updateAgentCli({ params: { provider: "claude" } }))).toMatchObject({
        _tag: "AgentCliUpdateFailed",
        message: "No write permission",
      });
      expect(yield* Effect.flip(updateAgentCli({ params: { provider: "antigravity" } }))).toMatchObject({
        _tag: "ProviderUnavailable",
      });
    }),
  );
});

test("an update goes on when nobody waits for it, and there is one at a time", async () => {
  const started = join(dir, "started");
  const claude = fakeCli("slow", "2.0.9", `echo x >> '${started}'; sleep 0.5; echo 2.1.0 > "$V"`);
  await run(
    { claude },
    Effect.gen(function* () {
      const { updateAgentCli } = yield* HttpApiClient.make(Api);
      const update = updateAgentCli({ params: { provider: "claude" } });
      const waiting = yield* Effect.forkScoped(update);
      const until = (done: () => boolean) =>
        Effect.sync(done).pipe(
          Effect.repeat({ until: (value) => value, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        );
      yield* until(() => existsSync(started));
      waiting.interruptUnsafe();
      expect(yield* Effect.flip(update)).toMatchObject({ message: "An update is already in progress" });
      yield* until(() => readFileSync(`${claude}.version`, "utf8") === "2.1.0\n");
      expect(readFileSync(started, "utf8")).toBe("x\n");
    }),
  );
});

test("the output is shown as a terminal would, and only its end", () => {
  expect(lastLines("\x1b[32mDone\x1b[0m\r\n\n 10%\r100%\n")).toBe("Done\n100%");
  expect(lastLines("1\n2\n3\n4\n5\n6")).toBe("2\n3\n4\n5\n6");
});
