import { expect, test } from "bun:test";
import { type ExternalAppsDeps, openInEditor, openInTerminal } from "../src/host/externalApps";

interface RecordedCall {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string | undefined;
}

const makeHarness = (
  overrides: {
    readonly env?: NodeJS.ProcessEnv;
    readonly existingPaths?: ReadonlyArray<string>;
  } = {},
) => {
  const calls: Array<RecordedCall> = [];
  const existing = new Set(overrides.existingPaths ?? []);

  const deps: ExternalAppsDeps = {
    env: overrides.env ?? {},
    homeDir: "/Users/me",
    exists: (p) => existing.has(p),
    runCommand: async (command, args, options) => {
      calls.push({ command, args, cwd: options?.cwd });
      return { ok: true };
    },
  };

  return { deps, calls };
};

test("openInEditor and openInTerminal reject relative and missing paths", async () => {
  const { deps, calls } = makeHarness({ existingPaths: ["/Users/me/repo"] });

  const relEditor = await openInEditor("relative/path", deps);
  expect(relEditor).toEqual({ ok: false, error: expect.stringContaining("must be absolute") });

  const missingEditor = await openInEditor("/Users/me/missing", deps);
  expect(missingEditor).toEqual({ ok: false, error: expect.stringContaining("does not exist") });

  const relTerm = await openInTerminal("relative/path", deps);
  expect(relTerm.ok).toBe(false);

  const missingTerm = await openInTerminal("/Users/me/missing", deps);
  expect(missingTerm.ok).toBe(false);

  expect(calls).toEqual([]);
});

test("openInEditor prefers HIRAMAKE_EDITOR with quoted flags and passes path with spaces as a single argv token", async () => {
  const target = "/Users/me/my repo/$(touch pwn)";
  const { deps, calls } = makeHarness({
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
  const { deps, calls } = makeHarness({
    env: { VISUAL: "nvim", EDITOR: "vim" },
    existingPaths: [target, "/Applications/Visual Studio Code.app", "/Applications/Zed.app"],
  });

  const res = await openInEditor(target, deps);
  expect(res).toEqual({ ok: true });
  expect(calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Visual Studio Code", target], cwd: undefined }]);

  // Cursor takes precedence over VS Code when both exist
  const withCursor = makeHarness({
    env: { EDITOR: "vi" },
    existingPaths: [target, "/Users/me/Applications/Cursor.app", "/Applications/Visual Studio Code.app"],
  });
  const res2 = await openInEditor(target, withCursor.deps);
  expect(res2).toEqual({ ok: true });
  expect(withCursor.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Cursor", target], cwd: undefined }]);

  // Falls back to what the system opens it with when no GUI app or CLI matches
  const fallback = makeHarness({
    env: { EDITOR: "nano" },
    existingPaths: [target],
  });
  const res3 = await openInEditor(target, fallback.deps);
  expect(res3).toEqual({ ok: true });
  expect(fallback.calls).toEqual([{ command: "/usr/bin/open", args: [target], cwd: undefined }]);
});

test("openInTerminal handles HIRAMAKE_TERMINAL, macOS terminal priority, and Terminal fallback", async () => {
  const dir = "/Users/me/repo";

  // Explicit HIRAMAKE_TERMINAL
  const custom = makeHarness({
    env: { HIRAMAKE_TERMINAL: "iTerm" },
    existingPaths: [dir, "/Applications/iTerm.app"],
  });
  expect(await openInTerminal(dir, custom.deps)).toEqual({ ok: true });
  expect(custom.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "iTerm", dir], cwd: undefined }]);

  // Priority order (Ghostty before Warp)
  const priority = makeHarness({
    existingPaths: [dir, "/Applications/Ghostty.app", "/Applications/Warp.app"],
  });
  expect(await openInTerminal(dir, priority.deps)).toEqual({ ok: true });
  expect(priority.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Ghostty", dir], cwd: undefined }]);

  // Fallback to Terminal.app on macOS
  const fallback = makeHarness({
    existingPaths: [dir],
  });
  expect(await openInTerminal(dir, fallback.deps)).toEqual({ ok: true });
  expect(fallback.calls).toEqual([{ command: "/usr/bin/open", args: ["-a", "Terminal", dir], cwd: undefined }]);
});
