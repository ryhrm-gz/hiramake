/**
 * Terminal fixtures: `TerminalInfo` builders, terminal query Layers, and a
 * scripted stand-in for the PTY WebSocket, so xterm draws real output.
 */
import type { TerminalInfo } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { CommandError } from "../services/Commands";
import { DesktopBridge } from "../services/DesktopBridge";
import { TerminalSocket, type TerminalSocketConnection } from "../components/terminal/lib/TerminalMounts";
import { CloseTerminal, CreateTerminal, WorktreeTerminals } from "../services/TerminalQueries";
import { at, FIXTURE_CWD, FIXTURE_HOME } from "./workspace";

export const makeTerminalInfo = (terminalId: string, overrides: Partial<TerminalInfo> = {}): TerminalInfo => ({
  terminalId,
  cwd: FIXTURE_CWD,
  shell: "/bin/zsh",
  title: "zsh",
  cols: 80,
  rows: 24,
  status: "running",
  exitCode: null,
  createdAt: at(0),
  ...overrides,
});

// --- Scripted PTY ---------------------------------------------------------

const ESC = "\u001b[";
const green = (s: string) => `${ESC}32m${s}${ESC}0m`;
const blue = (s: string) => `${ESC}34m${s}${ESC}0m`;
const red = (s: string) => `${ESC}31m${s}${ESC}0m`;
const dim = (s: string) => `${ESC}2m${s}${ESC}0m`;
const bold = (s: string) => `${ESC}1m${s}${ESC}0m`;

export const PROMPT = `${blue("~/src/hiramake")} ${dim("main")} ${green("❯")} `;

/** A shell session: what it printed so far. Typing `exit` ends it. */
export interface TerminalScript {
  /** Written once the socket opens, after `Ready`. Use `\r\n` for new lines. */
  readonly output?: string;
  /** Closes without opening, as when the server is gone: the panel shows "disconnected". */
  readonly refuse?: boolean;
}

export const sampleSession = [
  `${PROMPT}git status --short`,
  ` ${red("M")} apps/desktop/src/renderer/App.ts`,
  ` ${red("M")} apps/desktop/src/renderer/sharedStyles.ts`,
  `${green("??")} apps/desktop/src/renderer/fixtures/`,
  `${PROMPT}bun test apps/desktop`,
  "bun test v1.4.5",
  "",
  `${green("✓")} ThreadPanel renders tool cards ${dim("[2.10ms]")}`,
  `${green("✓")} GitDiffPanel selects the first file ${dim("[1.42ms]")}`,
  `${red("✗")} App keeps drafts across worktree switches ${dim("[8.03ms]")}`,
  "",
  ` ${green("141 pass")}`,
  ` ${red("1 fail")}`,
  `Ran 142 tests across 11 files. ${dim("[5.14s]")}`,
  PROMPT,
].join("\r\n");

export const longSession =
  Array.from(
    { length: 300 },
    (_, i) =>
      `${dim(String(i).padStart(4, " "))}  ${bold("build")} chunk-${i}.js  ${green(`${(i * 1.7).toFixed(1)} kB`)}`,
  ).join("\r\n") + `\r\n${PROMPT}`;

const encoder = new TextEncoder();

/** A WebSocket stand-in that plays a script and echoes what is typed. */
class ScriptedConnection implements TerminalSocketConnection {
  binaryType: BinaryType = "blob";
  readyState: WebSocket["readyState"] = WebSocket.CONNECTING;
  onopen: TerminalSocketConnection["onopen"] = null;
  onmessage: TerminalSocketConnection["onmessage"] = null;
  onclose: TerminalSocketConnection["onclose"] = null;
  onerror: TerminalSocketConnection["onerror"] = null;
  private line = "";

  constructor(
    private readonly terminalId: string,
    private readonly script: TerminalScript,
  ) {
    setTimeout(() => this.start(), 120);
  }

  private get self(): WebSocket {
    return this as unknown as WebSocket;
  }

  private start() {
    if (this.readyState !== WebSocket.CONNECTING) return;
    if (this.script.refuse === true) {
      this.readyState = WebSocket.CLOSED;
      this.onclose?.call(this.self, new CloseEvent("close", { code: 1006 }));
      return;
    }
    this.readyState = WebSocket.OPEN;
    this.onopen?.call(this.self, new Event("open"));
    this.text({ _tag: "Ready", terminalId: this.terminalId, status: "running", exitCode: null, cols: 80, rows: 24 });
    if (this.script.output !== undefined) this.write(this.script.output);
  }

  private text(message: unknown) {
    this.onmessage?.call(this.self, new MessageEvent("message", { data: JSON.stringify(message) }));
  }

  private write(data: string) {
    const bytes = encoder.encode(data);
    this.onmessage?.call(this.self, new MessageEvent("message", { data: bytes.buffer.slice(0, bytes.byteLength) }));
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (typeof data !== "string") return;
    const message = JSON.parse(data) as { _tag: string; data?: string };
    if (message._tag !== "Input" || message.data === undefined) return;
    for (const ch of message.data) {
      if (ch === "\r") {
        const command = this.line.trim();
        this.line = "";
        if (command === "exit") {
          this.text({ _tag: "Exited", exitCode: 0, signal: null });
          return;
        }
        this.write(
          command === "" ? `\r\n${PROMPT}` : `\r\n${dim(`(workbench) ${command}: not a real shell`)}\r\n${PROMPT}`,
        );
      } else if (ch === "\u007f") {
        if (this.line.length > 0) {
          this.line = this.line.slice(0, -1);
          this.write("\b \b");
        }
      } else if (ch >= " ") {
        this.line += ch;
        this.write(ch);
      }
    }
  }

  close() {
    this.readyState = WebSocket.CLOSED;
  }
}

/**
 * The terminal transport for a case: each terminal plays `scripts[id]`, or
 * `sampleSession` when it has none. Includes the `DesktopBridge` the mount
 * reads its server URL from.
 */
export const terminalSocketLayer = (scripts: Readonly<Record<string, TerminalScript>> = {}) =>
  Layer.mergeAll(
    Layer.succeed(TerminalSocket, {
      open: (url) => {
        const id = decodeURIComponent(new URL(url).pathname.split("/").at(-2) ?? "");
        return new ScriptedConnection(id, scripts[id] ?? { output: sampleSession });
      },
    }),
    DesktopBridge.layer({
      serverUrl: "http://workbench.invalid",
      serverToken: "token",
      defaultCwd: FIXTURE_CWD,
      homeDir: FIXTURE_HOME,
    }),
  );

// --- Terminal queries -----------------------------------------------------

let created = 0;

/** Terminal queries over a list that starts as `terminals`; new terminals get fresh ids. */
export const terminalsLayer = (terminals: ReadonlyArray<TerminalInfo>) =>
  Layer.unwrap(
    Effect.sync(() => {
      let open = terminals;
      return Layer.mergeAll(
        WorktreeTerminals.toLayer(({ path }) => Effect.sync(() => open.map((t) => ({ ...t, cwd: path })))),
        CreateTerminal.toLayer(({ cwd }) =>
          Effect.sync(() => {
            const terminal = makeTerminalInfo(`term-new-${++created}`, { cwd });
            open = [...open, terminal];
            return terminal;
          }).pipe(Effect.delay("300 millis")),
        ),
        CloseTerminal.toLayer(({ terminalId }) =>
          Effect.sync(() => {
            open = open.filter((t) => t.terminalId !== terminalId);
            return { terminalId };
          }),
        ),
      );
    }),
  );

/** The terminal list never loads. */
export const terminalsLoadingLayer = Layer.mergeAll(
  WorktreeTerminals.toLayer(() => Effect.never),
  CreateTerminal.toLayer(() => Effect.never),
  CloseTerminal.toLayer(({ terminalId }) => Effect.succeed({ terminalId })),
);

/** No terminals yet, and creating one fails with `message`. */
export const terminalsCreateFailingLayer = (message: string) =>
  Layer.mergeAll(
    WorktreeTerminals.toLayer(() => Effect.succeed([])),
    CreateTerminal.toLayer(() => Effect.fail(new CommandError({ message }))),
    CloseTerminal.toLayer(({ terminalId }) => Effect.succeed({ terminalId })),
  );
