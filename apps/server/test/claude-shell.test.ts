import { expect, test } from "bun:test";
import { claudeShellScript } from "../src/providers/claudeShell";

test("a server that was started from a thread does not have hiramake's own file read itself", () => {
  const alone = claudeShellScript(undefined);
  expect(claudeShellScript("/Users/me/.hiramake/claude-shell.sh")).toBe(alone);
  expect(claudeShellScript("")).toBe(alone);
  expect(claudeShellScript("/Users/me/env.sh")).toBe(
    `${alone}if [ -r '/Users/me/env.sh' ]; then\n  . '/Users/me/env.sh'\nfi\n`,
  );
});

test("the file does nothing in bash, also where an unset variable is an error", () => {
  const { exitCode, stderr } = Bun.spawnSync(["/bin/bash", "-euc", claudeShellScript(undefined)]);
  expect(stderr.toString()).toBe("");
  expect(exitCode).toBe(0);
});
