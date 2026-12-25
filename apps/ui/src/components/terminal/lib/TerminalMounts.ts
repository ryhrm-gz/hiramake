import type { WebglAddon as WebglAddonType } from "@xterm/addon-webgl";
import type { IDisposable, Terminal as XTerm } from "@xterm/xterm";
import { Context, Effect, Option, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { TERMINAL_READ_BYTES, TerminalClientMessage, TerminalServerMessage } from "@hiramake/protocol";
import { ServerConnection, signedSocketUrl } from "../../../services/ServerConnection";
import { onColorSchemeChange, terminalTheme } from "./terminalTheme";
import { takeKeyboard } from "../../app/lib/windowParts";

export const TerminalMountEvent = Schema.Union([
  Schema.TaggedStruct("Connected", {}),
  Schema.TaggedStruct("Disconnected", {}),
  /** The shell has ended. */
  Schema.TaggedStruct("Exited", {}),
]);
export type TerminalMountEvent = typeof TerminalMountEvent.Type;

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(TerminalClientMessage));
const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(TerminalServerMessage));

const isToggleShortcut = (ev: KeyboardEvent): boolean => {
  if (ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === "`") return true;
  if (ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "j") return true;
  return false;
};

const isNativeClipboardShortcut = (ev: KeyboardEvent, term: XTerm): boolean => {
  if (!ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return false;
  const key = ev.key.toLowerCase();
  if (key === "v") return true;
  if (key === "c" && term.hasSelection()) return true;
  return false;
};

/** The part of a WebSocket the terminal mount uses. */
export type TerminalSocketConnection = Pick<
  WebSocket,
  "binaryType" | "readyState" | "send" | "close" | "onopen" | "onmessage" | "onclose" | "onerror"
>;

/**
 * Opens the PTY WebSocket for a terminal. A Reference, so the app needs no
 * Layer for it; the workbench swaps in a scripted fake.
 */
export const TerminalSocket = Context.Reference<{ readonly open: (url: string) => TerminalSocketConnection }>(
  "hiramake/ui/TerminalSocket",
  { defaultValue: () => ({ open: (url) => new WebSocket(url) }) },
);

/** Shows output in the terminal, and tells how much of it was read: xterm takes far more at once than it can draw. */
export const outputReader = (term: Pick<XTerm, "write">, tell: (bytes: number) => void) => {
  let untold = 0;
  return (data: Uint8Array) =>
    term.write(data, () => {
      untold += data.byteLength;
      if (untold < TERMINAL_READ_BYTES) return;
      tell(untold);
      untold = 0;
    });
};

export const AttachTerminal = Mount.makeStream(
  "AttachTerminal",
  { args: { terminalId: Schema.String, takesKeyboard: Schema.Boolean } },
  (node: HTMLElement, args) =>
    Stream.callback<TerminalMountEvent, never, ServerConnection>(
      Effect.fnUntraced(function* (queue) {
        const connection = yield* ServerConnection;
        const sockets = yield* TerminalSocket;
        const [{ Terminal }, { FitAddon }, { WebLinksAddon }, { WebglAddon }] = yield* Effect.promise(() =>
          Promise.all([
            import("@xterm/xterm"),
            import("@xterm/addon-fit"),
            import("@xterm/addon-web-links"),
            import("@xterm/addon-webgl"),
          ]),
        );
        const wsUrl = yield* signedSocketUrl(connection, `/terminals/${encodeURIComponent(args.terminalId)}/ws`);

        let disposed = false;
        let exited = false;
        let lastCols = 0;
        let lastRows = 0;
        let rafId: number | null = null;

        const term = new Terminal({
          cursorBlink: true,
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Hiragino Sans", "BIZ UDGothic", "Yu Gothic UI", "Noto Sans Mono CJK JP", monospace',
          fontSize: 13,
          lineHeight: 1.35,
          scrollback: 5000,
          theme: terminalTheme(node),
        });

        const fitAddon = new FitAddon();
        const webLinksAddon = new WebLinksAddon((_event, uri) => {
          if (typeof window !== "undefined") {
            window.open(uri, "_blank", "noopener,noreferrer");
          }
        });

        term.loadAddon(fitAddon);
        term.loadAddon(webLinksAddon);
        term.open(node);

        const stopFollowingColorScheme = onColorSchemeChange(() => {
          term.options.theme = terminalTheme(node);
        });

        let webglAddon: WebglAddonType | null = null;
        let contextLossSub: IDisposable | null = null;
        try {
          const addon = new WebglAddon();
          term.loadAddon(addon);
          webglAddon = addon;
          contextLossSub = addon.onContextLoss(() => {
            contextLossSub?.dispose();
            contextLossSub = null;
            try {
              webglAddon?.dispose();
            } catch {
              // ignore
            }
            webglAddon = null;
          });
        } catch {
          // WebGL2 unavailable; fall back to the default DOM renderer.
        }

        term.attachCustomKeyEventHandler((ev) => {
          if (isToggleShortcut(ev)) return false;
          if (isNativeClipboardShortcut(ev, term)) return false;
          return true;
        });

        const ws = sockets.open(wsUrl);
        ws.binaryType = "arraybuffer";

        const showOutput = outputReader(term, (bytes) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(encodeClientMessage({ _tag: "Read", bytes }));
        });

        const sendResize = () => {
          if (disposed || node.clientWidth <= 0 || node.clientHeight <= 0) return;
          fitAddon.fit();
          const { cols, rows } = term;
          if (cols > 0 && rows > 0 && (cols !== lastCols || rows !== lastRows)) {
            lastCols = cols;
            lastRows = rows;
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encodeClientMessage({ _tag: "Resize", cols, rows }));
            }
          }
        };

        const scheduleFit = () => {
          if (disposed || rafId !== null || typeof window === "undefined") return;
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            sendResize();
          });
        };

        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => scheduleFit()) : null;
        ro?.observe(node);

        const dataSub = term.onData((data) => {
          if (!disposed && !exited && ws.readyState === WebSocket.OPEN) {
            ws.send(encodeClientMessage({ _tag: "Input", data }));
          }
        });

        const resizeSub = term.onResize(({ cols, rows }) => {
          if (!disposed && cols > 0 && rows > 0 && (cols !== lastCols || rows !== lastRows)) {
            lastCols = cols;
            lastRows = rows;
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encodeClientMessage({ _tag: "Resize", cols, rows }));
            }
          }
        });

        ws.onopen = () => {
          if (disposed) return;
          lastCols = 0;
          lastRows = 0;
          sendResize();
          if (lastCols === 0) scheduleFit();
          if (!args.takesKeyboard) return;
          term.focus();
          takeKeyboard();
        };

        ws.onmessage = (ev) => {
          if (disposed) return;
          if (ev.data instanceof ArrayBuffer) {
            showOutput(new Uint8Array(ev.data));
            return;
          }
          if (typeof ev.data === "string") {
            const parsed = decodeServerMessage(ev.data);
            if (Option.isNone(parsed)) return;
            const msg = parsed.value;
            if (msg._tag === "Ready" && msg.status === "running") {
              Queue.offerUnsafe(queue, { _tag: "Connected" });
            } else {
              exited = true;
              Queue.offerUnsafe(queue, { _tag: "Exited" });
            }
          }
        };

        ws.onclose = () => {
          if (!disposed && !exited) {
            Queue.offerUnsafe(queue, { _tag: "Disconnected" });
          }
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            disposed = true;
            if (rafId !== null && typeof window !== "undefined") {
              window.cancelAnimationFrame(rafId);
            }
            ro?.disconnect();
            stopFollowingColorScheme();
            dataSub.dispose();
            resizeSub.dispose();
            ws.onopen = null;
            ws.onmessage = null;
            ws.onclose = null;
            ws.onerror = null;
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close(1000, "Detached");
            }
            contextLossSub?.dispose();
            contextLossSub = null;
            try {
              webglAddon?.dispose();
            } catch {
              // ignore
            }
            webglAddon = null;
            term.dispose();
          }),
        );
      }),
    ),
);
