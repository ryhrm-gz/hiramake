import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { serverMessages } from "./ServerLanguage";

export type ExternalActionResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

interface RunCommandOptions {
  readonly cwd?: string | undefined;
  readonly waitForExit?: boolean | undefined;
}

export interface ExternalAppsDeps {
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
  readonly exists: (path: string) => boolean;
  readonly runCommand: (
    command: string,
    args: ReadonlyArray<string>,
    options?: RunCommandOptions,
  ) => Promise<ExternalActionResult>;
}

const TTY_EDITORS = new Set(["vi", "vim", "nvim", "nano", "emacs", "pico", "ed", "less", "more", "view"]);

const MAC_EDITOR_BY_CLI: Readonly<Record<string, string>> = {
  code: "Visual Studio Code",
  cursor: "Cursor",
  zed: "Zed",
  subl: "Sublime Text",
};

const MAC_EDITORS: ReadonlyArray<string> = ["Cursor", "Visual Studio Code", "Zed", "Sublime Text"];

const MAC_TERMINALS: ReadonlyArray<string> = ["Ghostty", "Warp", "iTerm", "WezTerm", "Alacritty", "Kitty"];

function splitCommandTokens(raw: string): ReadonlyArray<string> {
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

const runCommand = (
  command: string,
  args: ReadonlyArray<string>,
  options?: RunCommandOptions,
): Promise<ExternalActionResult> =>
  new Promise((resolve) => {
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
      resolve({ ok: false, error: err.message });
    });

    if (waitForExit) {
      child.once("close", (code) => {
        if (code === 0) {
          resolve({ ok: true });
        } else {
          const detail = stderr.trim();
          resolve({
            ok: false,
            error:
              detail !== ""
                ? detail
                : serverMessages()("externalApp.exitedWithCode", {
                    command,
                    code: code ?? serverMessages()("externalApp.unknownCode"),
                  }),
          });
        }
      });
    } else {
      child.once("spawn", () => {
        child.unref();
        resolve({ ok: true });
      });
    }
  });

const systemDeps: ExternalAppsDeps = { env: process.env, homeDir: homedir(), exists: existsSync, runCommand };

const hasMacApp = (appName: string, deps: ExternalAppsDeps): boolean => {
  const normalized = appName.endsWith(".app") ? appName.slice(0, -4) : appName;
  return (
    deps.exists(join("/Applications", `${normalized}.app`)) ||
    deps.exists(join(deps.homeDir, "Applications", `${normalized}.app`)) ||
    (appName.endsWith(".app") && deps.exists(appName))
  );
};

const validateTargetPath = (targetPath: string, deps: ExternalAppsDeps): string | ExternalActionResult => {
  // As it is: a folder's name can end in a space.
  if (!isAbsolute(targetPath)) {
    return { ok: false, error: serverMessages()("externalApp.pathMustBeAbsolute", { targetPath }) };
  }
  if (!deps.exists(targetPath)) {
    return { ok: false, error: serverMessages()("externalApp.pathMissing", { targetPath }) };
  }
  return targetPath;
};

const openMacApp = (appName: string, targetPath: string, deps: ExternalAppsDeps): Promise<ExternalActionResult> =>
  deps.runCommand("/usr/bin/open", ["-a", appName, targetPath], { waitForExit: true });

export async function openInEditor(
  rawPath: string,
  deps: ExternalAppsDeps = systemDeps,
): Promise<ExternalActionResult> {
  const targetPath = validateTargetPath(rawPath, deps);
  if (typeof targetPath !== "string") return targetPath;

  const [editor, ...editorArgs] = splitCommandTokens(deps.env["HIRAMAKE_EDITOR"] ?? "");
  if (editor) {
    const canBeApp = !editor.includes("/") && editorArgs.length === 0;
    if (editor.endsWith(".app") || (canBeApp && hasMacApp(editor, deps))) return openMacApp(editor, targetPath, deps);
    const cliResult = await deps.runCommand(editor, [...editorArgs, targetPath]);
    if (cliResult.ok || !canBeApp) return cliResult;
    const appResult = await openMacApp(editor, targetPath, deps);
    return appResult.ok ? appResult : cliResult;
  }

  for (const raw of [deps.env["VISUAL"], deps.env["EDITOR"]]) {
    const [cmd, ...rest] = splitCommandTokens(raw ?? "");
    if (!cmd) continue;
    const base = basename(cmd).toLowerCase();
    if (TTY_EDITORS.has(base)) continue;

    if (!cmd.includes("/") && rest.length === 0) {
      const mapped = MAC_EDITOR_BY_CLI[base];
      if (mapped && hasMacApp(mapped, deps)) {
        const res = await openMacApp(mapped, targetPath, deps);
        if (res.ok) return res;
      }
    }
    const res = await deps.runCommand(cmd, [...rest, targetPath]);
    if (res.ok) return res;
  }

  for (const appName of MAC_EDITORS) {
    if (hasMacApp(appName, deps)) {
      const res = await openMacApp(appName, targetPath, deps);
      if (res.ok) return res;
    }
  }
  return deps.runCommand("/usr/bin/open", [targetPath], { waitForExit: true });
}

export async function openInTerminal(
  rawPath: string,
  deps: ExternalAppsDeps = systemDeps,
): Promise<ExternalActionResult> {
  const dir = validateTargetPath(rawPath, deps);
  if (typeof dir !== "string") return dir;

  const terminal = deps.env["HIRAMAKE_TERMINAL"]?.trim() ?? "";
  // An app's name can have spaces.
  if (!terminal.includes("/") && (terminal.endsWith(".app") || hasMacApp(terminal, deps))) {
    return openMacApp(terminal, dir, deps);
  }
  const [cmd, ...rest] = splitCommandTokens(terminal);
  if (cmd) {
    if (cmd.endsWith(".app") || (!cmd.includes("/") && rest.length === 0)) return openMacApp(cmd, dir, deps);
    return deps.runCommand(cmd, rest, { cwd: dir });
  }

  for (const appName of MAC_TERMINALS) {
    if (hasMacApp(appName, deps)) {
      const res = await openMacApp(appName, dir, deps);
      if (res.ok) return res;
    }
  }
  return openMacApp("Terminal", dir, deps);
}
