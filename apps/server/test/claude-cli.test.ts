import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { makeClaudeCli, SDK_CLAUDE_CODE_VERSION } from "../src/providers/ClaudeCli";

const dir = mkdtempSync(join(tmpdir(), "hiramake-claude-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const fakeClaude = (name: string, script: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return makeClaudeCli(path);
};

const explain = (cli: ReturnType<typeof makeClaudeCli>) => Effect.runPromise(cli.explain("it failed"));

test("a failure names an older Claude Code as a likely reason, and nothing else", async () => {
  expect(await explain(fakeClaude("old", "echo '2.0.9 (Claude Code)'"))).toStartWith(
    "it failed\nClaude Code 2.0.9 may be outdated",
  );
  expect(await explain(fakeClaude("same", `echo '${SDK_CLAUDE_CODE_VERSION} (Claude Code)'`))).toBe("it failed");
  expect(await explain(fakeClaude("newer", "echo '2.10.0 (Claude Code)'"))).toBe("it failed");
  expect(await explain(fakeClaude("silent", "exit 1"))).toBe("it failed");
  expect(await explain(makeClaudeCli(join(dir, "missing")))).toBe("it failed");
});

test("the version it is compared with is the one of the installed Agent SDK", () => {
  const sdk = dirname(Bun.resolveSync("@anthropic-ai/claude-agent-sdk", import.meta.dir));
  expect(JSON.parse(readFileSync(join(sdk, "package.json"), "utf8")).claudeCodeVersion).toBe(SDK_CLAUDE_CODE_VERSION);
});
