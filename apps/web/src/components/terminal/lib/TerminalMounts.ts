import type { Terminal as XTerm } from "@xterm/xterm";
import { Context, Effect, Option, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { TERMINAL_READ_BYTES, TerminalClientMessage, TerminalServerMessage } from "@hiramake/protocol";
import { ServerConnection, signedSocketUrl } from "../../../services/ServerConnection";
import { tellShownTerminal } from "./shownTerminals";
import { onPhone } from "../../../services/device";
import { scrollByTouch, withHeldControl } from "./terminalKeys";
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

const isNativeClipboardShortcut = (ev: KeyboardEvent, term: XTerm): boolean => {
  if (!ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return false;
  const key = ev.key.toLowerCase();
  return key === "v" || (key === "c" && term.hasSelection());
};

/** The part of a WebSocket the terminal mount uses. */
export type TerminalSocketConnection = Pick<
  WebSocket,
  "binaryType" | "readyState" | "send" | "close" | "onopen" | "onmessage" | "onclose"
>;

/**
 * Opens the PTY WebSocket for a terminal. A Reference, so the app needs no
 * Layer for it; the workbench swaps in a scripted fake.
 */
export const TerminalSocket = Context.Reference<{ readonly open: (url: string) => TerminalSocketConnection }>(
  "hiramake/web/TerminalSocket",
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

        let exited = false;
        let lastCols = 0;
        let lastRows = 0;
        let rafId: number | null = null;

        const term = new Terminal({
          cursorBlink: true,
          fontFamily: getComputedStyle(node).getPropertyValue("--font-mono"),
          // `text-xs`, as code has everywhere in the page
          fontSize: 12,
          lineHeight: 1.35,
          // Keep scrollback bounded so multiple open/reconnected terminals do not hold tens of MB of cell buffers.
          scrollback: 1500,
          // Or nothing could be selected in a program that takes the mouse, such as vim.
          macOptionClickForcesSelection: true,
          theme: terminalTheme(node),
        });

        const fitAddon = new FitAddon();
        const webLinksAddon = new WebLinksAddon((_event, uri) => {
          window.open(uri, "_blank", "noopener,noreferrer");
        });

        term.loadAddon(fitAddon);
        term.loadAddon(webLinksAddon);
        term.open(node);
        const touching = new AbortController();
        if (onPhone()) scrollByTouch(node, touching.signal);

        const stopFollowingColorScheme = onColorSchemeChange(() => {
          term.options.theme = terminalTheme(node);
        });

        // Keep WebGL2 for crisp box-drawing glyphs at lineHeight 1.35 while visible, and explicitly lose the context on
        // unmount so WebKit immediately reclaims GPU/IOSurface buffers instead of retaining them across tab switches.
        let webglAddon: InstanceType<typeof WebglAddon> | null = null;
        try {
          const addon = new WebglAddon();
          term.loadAddon(addon);
          webglAddon = addon;
          addon.onContextLoss(() => {
            addon.dispose();
            if (webglAddon === addon) webglAddon = null;
          });
        } catch {
          // WebGL2 unavailable; fall back to the default DOM renderer.
        }

        term.attachCustomKeyEventHandler((ev) => !isNativeClipboardShortcut(ev, term));

        const ws = sockets.open(wsUrl);
        ws.binaryType = "arraybuffer";

        const showOutput = outputReader(term, (bytes) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(encodeClientMessage({ _tag: "Read", bytes }));
        });

        const sendResize = () => {
          if (node.clientWidth <= 0 || node.clientHeight <= 0) return;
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
          if (rafId !== null) return;
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            sendResize();
          });
        };

        const ro = new ResizeObserver(() => scheduleFit());
        ro.observe(node);

        const dataSub = term.onData((data) => {
          if (!exited && ws.readyState === WebSocket.OPEN) {
            ws.send(encodeClientMessage({ _tag: "Input", data: withHeldControl(term, data) }));
          }
        });

        ws.onopen = () => {
          lastCols = 0;
          lastRows = 0;
          sendResize();
          if (lastCols === 0) scheduleFit();
          if (!args.takesKeyboard) return;
          term.focus();
          takeKeyboard();
        };

        ws.onmessage = (ev) => {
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
          if (!exited) Queue.offerUnsafe(queue, { _tag: "Disconnected" });
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            ro.disconnect();
            touching.abort();
            stopFollowingColorScheme();
            dataSub.dispose();
            ws.onopen = null;
            ws.onmessage = null;
            ws.onclose = null;
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close(1000, "Detached");
            }
            if (webglAddon !== null) {
              const canvas = node.querySelector("canvas");
              const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
              webglAddon.dispose();
              webglAddon = null;
              gl?.getExtension("WEBGL_lose_context")?.loseContext();
            }
            term.dispose();
          }),
        );
        yield* tellShownTerminal(args.terminalId, term);
      }),
    ),
);
