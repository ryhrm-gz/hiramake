import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { ExternalActionResult } from "../preload/api";

export interface RunCommandOptions {
  readonly cwd?: string | undefined;
  readonly waitForExit?: boolean | undefined;
}

export interface ExternalAppsDeps {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
  readonly exists: (path: string) => boolean;
  readonly statIsDirectory: (path: string) => boolean;
  readonly runCommand: (
    command: string,
    args: ReadonlyArray<string>,
    options?: RunCommandOptions,
  ) => Promise<ExternalActionResult>;
  readonly openPath: (path: string) => Promise<string>;
}

const TTY_EDITORS = new Set(["vi", "vim", "nvim", "nano", "emacs", "pico", "ed", "less", "more", "view"]);

const MAC_EDITOR_BY_CLI: Readonly<Record<string, string>> = {
  code: "Visual Studio Code",
  cursor: "Cursor",
  zed: "Zed",
  subl: "Sublime Text",
};

const MAC_EDITORS: ReadonlyArray<string> = ["Cursor", "Visual Studio Code", "Zed", "Sublime Text"];
const CLI_EDITORS: ReadonlyArray<string> = ["cursor", "code", "zed"];

const MAC_TERMINALS: ReadonlyArray<string> = ["Ghostty", "Warp", "iTerm", "WezTerm", "Alacritty", "Kitty"];
const LINUX_TERMINALS: ReadonlyArray<string> = [
  "x-terminal-emulator",
  "gnome-terminal",
  "konsole",
  "kitty",
  "alacritty",
  "xterm",
];

export function splitCommandTokens(raw: string): ReadonlyArray<string> {
  const tokens: Array<string> = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let hasToken = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < raw.length) {
        current += raw[++i]!;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

const defaultRunCommand = (
  command: string,
  args: ReadonlyArray<string>,
  options?: RunCommandOptions,
): Promise<ExternalActionResult> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (result: ExternalActionResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const waitForExit = options?.waitForExit === true;
    const child = spawn(command, [...args], {
      cwd: options?.cwd,
      shell: false,
      detached: !waitForExit,
      stdio: waitForExit ? ["ignore", "ignore", "pipe"] : "ignore",
    });

    let stderr = "";
    if (waitForExit && child.stderr) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
    }

    child.once("error", (err) => {
      finish({ ok: false, error: err.message });
    });

    if (waitForExit) {
      child.once("close", (code) => {
        if (code === 0) {
          finish({ ok: true });
        } else {
          const detail = stderr.trim();
          finish({
            ok: false,
            error: detail !== "" ? detail : `${command} が終了コード ${code ?? "不明"} で終了しました`,
          });
        }
      });
    } else {
      child.once("spawn", () => {
        child.unref();
        finish({ ok: true });
      });
    }
  });

const defaultDeps = (overrides?: Partial<ExternalAppsDeps>): ExternalAppsDeps => ({
  platform: overrides?.platform ?? process.platform,
  env: overrides?.env ?? process.env,
  homeDir: overrides?.homeDir ?? homedir(),
  exists: overrides?.exists ?? existsSync,
  statIsDirectory:
    overrides?.statIsDirectory ??
    ((p) => {
      try {
        return statSync(p).isDirectory();
      } catch {
        return false;
      }
    }),
  runCommand: overrides?.runCommand ?? defaultRunCommand,
  openPath: overrides?.openPath ?? (async () => "ファイルを開くアプリが設定されていません"),
});

const hasMacApp = (appName: string, deps: ExternalAppsDeps): boolean => {
  const normalized = appName.endsWith(".app") ? appName.slice(0, -4) : appName;
  return (
    deps.exists(join("/Applications", `${normalized}.app`)) ||
    deps.exists(join(deps.homeDir, "Applications", `${normalized}.app`)) ||
    (appName.endsWith(".app") && deps.exists(appName))
  );
};

const validateTargetPath = (rawPath: string, deps: ExternalAppsDeps): string | ExternalActionResult => {
  const targetPath = rawPath.trim();
  if (targetPath === "" || !isAbsolute(targetPath)) {
    return { ok: false, error: `パスは絶対パスで指定してください: ${rawPath}` };
  }
  if (!deps.exists(targetPath)) {
    return { ok: false, error: `パスが存在しません: ${targetPath}` };
  }
  return targetPath;
};

const openMacApp = (appName: string, targetPath: string, deps: ExternalAppsDeps): Promise<ExternalActionResult> =>
  deps.runCommand("/usr/bin/open", ["-a", appName, targetPath], { waitForExit: true });

export async function openInEditor(
  rawPath: string,
  overrides?: Partial<ExternalAppsDeps>,
): Promise<ExternalActionResult> {
  const deps = defaultDeps(overrides);
  const validated = validateTargetPath(rawPath, deps);
  if (typeof validated !== "string") return validated;
  const targetPath = validated;

  const hiramakeEditor = deps.env["HIRAMAKE_EDITOR"]?.trim();
  if (hiramakeEditor) {
    const tokens = splitCommandTokens(hiramakeEditor);
    if (tokens.length > 0) {
      const [cmd, ...rest] = tokens;
      if (cmd !== undefined) {
        if (
          deps.platform === "darwin" &&
          (cmd.endsWith(".app") || (!cmd.includes("/") && rest.length === 0 && hasMacApp(cmd, deps)))
        ) {
          return openMacApp(cmd, targetPath, deps);
        }
        const cliResult = await deps.runCommand(cmd, [...rest, targetPath]);
        if (cliResult.ok) return cliResult;
        if (deps.platform === "darwin" && !cmd.includes("/") && rest.length === 0) {
          const appResult = await openMacApp(cmd, targetPath, deps);
          if (appResult.ok) return appResult;
        }
        return cliResult;
      }
    }
  }

  for (const envVar of [deps.env["VISUAL"], deps.env["EDITOR"]]) {
    const raw = envVar?.trim();
    if (!raw) continue;
    const tokens = splitCommandTokens(raw);
    const cmd = tokens[0];
    if (!cmd) continue;
    const rest = tokens.slice(1);
    const base = basename(cmd)
      .toLowerCase()
      .replace(/\.exe$/, "");
    if (TTY_EDITORS.has(base)) continue;

    if (deps.platform === "darwin" && !cmd.includes("/") && rest.length === 0) {
      const mapped = MAC_EDITOR_BY_CLI[base];
      if (mapped && hasMacApp(mapped, deps)) {
        const res = await openMacApp(mapped, targetPath, deps);
        if (res.ok) return res;
      }
    }
    const res = await deps.runCommand(cmd, [...rest, targetPath]);
    if (res.ok) return res;
  }

  if (deps.platform === "darwin") {
    for (const appName of MAC_EDITORS) {
      if (hasMacApp(appName, deps)) {
        const res = await openMacApp(appName, targetPath, deps);
        if (res.ok) return res;
      }
    }
  } else {
    for (const cli of CLI_EDITORS) {
      const res = await deps.runCommand(cli, [targetPath]);
      if (res.ok) return res;
    }
  }

  const openErr = await deps.openPath(targetPath);
  return openErr === "" ? { ok: true } : { ok: false, error: openErr };
}

export async function openInTerminal(
  rawPath: string,
  overrides?: Partial<ExternalAppsDeps>,
): Promise<ExternalActionResult> {
  const deps = defaultDeps(overrides);
  const validated = validateTargetPath(rawPath, deps);
  if (typeof validated !== "string") return validated;
  const dir = deps.statIsDirectory(validated) ? validated : dirname(validated);

  const hiramakeTerminal = deps.env["HIRAMAKE_TERMINAL"]?.trim();
  if (hiramakeTerminal) {
    if (
      deps.platform === "darwin" &&
      !hiramakeTerminal.includes("/") &&
      (hiramakeTerminal.endsWith(".app") || hasMacApp(hiramakeTerminal, deps) || !hiramakeTerminal.includes(" "))
    ) {
      return openMacApp(hiramakeTerminal, dir, deps);
    }
    const tokens = splitCommandTokens(hiramakeTerminal);
    const cmd = tokens[0];
    if (cmd) {
      const rest = tokens.slice(1);
      if (deps.platform === "darwin" && (cmd.endsWith(".app") || (!cmd.includes("/") && rest.length === 0))) {
        return openMacApp(cmd, dir, deps);
      }
      return deps.runCommand(cmd, rest, { cwd: dir });
    }
  }

  if (deps.platform === "darwin") {
    for (const appName of MAC_TERMINALS) {
      if (hasMacApp(appName, deps)) {
        const res = await openMacApp(appName, dir, deps);
        if (res.ok) return res;
      }
    }
    return openMacApp("Terminal", dir, deps);
  }

  if (deps.platform === "win32") {
    const wt = await deps.runCommand("wt", ["-d", dir]);
    if (wt.ok) return wt;
    return deps.runCommand("cmd.exe", ["/C", "start", "cmd.exe"], { cwd: dir });
  }

  for (const bin of LINUX_TERMINALS) {
    const res = await deps.runCommand(bin, [], { cwd: dir });
    if (res.ok) return res;
  }
  return { ok: false, error: "ターミナルアプリが見つかりません。環境変数 HIRAMAKE_TERMINAL で指定してください。" };
}
