import { expect, test } from "bun:test";
import { openInEditor, openInTerminal, type ExternalAppsDeps } from "../src/main/externalApps";
import type { ExternalActionResult } from "../src/preload/api";

interface RecordedCall {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string | undefined;
}

const makeHarness = (
  overrides: {
    readonly platform?: NodeJS.Platform;
    readonly env?: NodeJS.ProcessEnv;
    readonly homeDir?: string;
    readonly existingPaths?: ReadonlyArray<string>;
    readonly files?: ReadonlyArray<string>;
    readonly runResult?: (call: RecordedCall) => ExternalActionResult;
    readonly openPathResult?: string;
  } = {},
) => {
  const calls: Array<RecordedCall> = [];
  const openedPaths: Array<string> = [];
  const existing = new Set(overrides.existingPaths ?? []);
  const files = new Set(overrides.files ?? []);

  const deps: ExternalAppsDeps = {
    platform: overrides.platform ?? "darwin",
    env: overrides.env ?? {},
    homeDir: overrides.homeDir ?? "/Users/me",
    exists: (p) => existing.has(p),
    statIsDirectory: (p) => existing.has(p) && !files.has(p),
    runCommand: async (command, args, options) => {
      const call: RecordedCall = { command, args, cwd: options?.cwd };
      calls.push(call);
      return overrides.runResult ? overrides.runResult(call) : { ok: true };
    },
    openPath: async (p) => {
      openedPaths.push(p);
      return overrides.openPathResult ?? "";
    },
  };

  return { deps, calls, openedPaths };
};

test("openInEditor and openInTerminal reject relative and missing paths", async () => {
  const { deps, calls } = makeHarness({ existingPaths: ["/Users/me/repo"] });

  const relEditor = await openInEditor("relative/path", deps);
  expect(relEditor.ok).toBe(false);
  expect(relEditor.error).toContain("絶対パス");

  const missingEditor = await openInEditor("/Users/me/missing", deps);
  expect(missingEditor.ok).toBe(false);
  expect(missingEditor.error).toContain("存在しません");

  const relTerm = await openInTerminal("relative/path", deps);
  expect(relTerm.ok).toBe(false);

  const missingTerm = await openInTerminal("/Users/me/missing", deps);
  expect(missingTerm.ok).toBe(false);

  expect(calls).toEqual([]);
});

test("openInEditor prefers HIRAMAKE_EDITOR with quoted flags and passes path with spaces as a single argv token", async () => {
  const target = "/Users/me/my repo/$(touch pwn)";
  const { deps, calls } = makeHarness({
    platform: "darwin",
    env: { HIRAMAKE_EDITOR: '"/opt/Custom Editor/bin/ed" --reuse-window' },
    existingPaths: [target],
  });

  const res = await openInEditor(target, deps);
  expect(res).toEqual({ ok: true });
  expect(calls).toEqual([
    {
      command: "/opt/Custom Editor/bin/ed",
      args: ["--reuse-window", target],
      cwd: undefined,
    },
  ]);
});

test("openInEditor detects macOS editors in priority order and skips TTY EDITOR/VISUAL", async () => {
  const target = "/Users/me/repo";
  const { deps, calls, openedPaths } = makeHarness({
    platform: "darwin",
    env: { VISUAL: "nvim", EDITOR: "vim" },
    existingPaths: [target, "/Applications/Visual Studio Code.app", "/Applications/Zed.app"],
  });

  const res = await openInEditor(target, deps);
  expect(res).toEqual({ ok: true });
  expect(calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Visual Studio Code", target], cwd: undefined }]);
  expect(openedPaths).toEqual([]);

  // Cursor takes precedence over VS Code when both exist
  const withCursor = makeHarness({
    platform: "darwin",
    env: { EDITOR: "vi" },
    existingPaths: [target, "/Users/me/Applications/Cursor.app", "/Applications/Visual Studio Code.app"],
  });
  const res2 = await openInEditor(target, withCursor.deps);
  expect(res2).toEqual({ ok: true });
  expect(withCursor.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Cursor", target], cwd: undefined }]);

  // Falls back to shell.openPath when no GUI app or CLI matches
  const fallback = makeHarness({
    platform: "darwin",
    env: { EDITOR: "nano" },
    existingPaths: [target],
  });
  const res3 = await openInEditor(target, fallback.deps);
  expect(res3).toEqual({ ok: true });
  expect(fallback.openedPaths).toEqual([target]);
});

test("openInTerminal handles HIRAMAKE_TERMINAL, macOS terminal priority, Terminal fallback, and file dirname", async () => {
  const dir = "/Users/me/repo";
  const filePath = "/Users/me/repo/src/index.ts";

  // Explicit HIRAMAKE_TERMINAL
  const custom = makeHarness({
    platform: "darwin",
    env: { HIRAMAKE_TERMINAL: "iTerm" },
    existingPaths: [dir, "/Applications/iTerm.app"],
  });
  expect(await openInTerminal(dir, custom.deps)).toEqual({ ok: true });
  expect(custom.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "iTerm", dir], cwd: undefined }]);

  // Priority order (Ghostty before Warp) and file path -> dirname
  const fileCase = makeHarness({
    platform: "darwin",
    existingPaths: [filePath, "/Applications/Ghostty.app", "/Applications/Warp.app"],
    files: [filePath],
  });
  expect(await openInTerminal(filePath, fileCase.deps)).toEqual({ ok: true });
  expect(fileCase.calls).toEqual([
    { command: "/usr/bin/open", args: ["-a", "Ghostty", "/Users/me/repo/src"], cwd: undefined },
  ]);

  // Fallback to Terminal.app on macOS
  const fallback = makeHarness({
    platform: "darwin",
    existingPaths: [dir],
  });
  expect(await openInTerminal(dir, fallback.deps)).toEqual({ ok: true });
  expect(fallback.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Terminal", dir], cwd: undefined }]);
});
