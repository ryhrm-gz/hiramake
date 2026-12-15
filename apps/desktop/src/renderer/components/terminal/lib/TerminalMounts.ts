import type { WebglAddon as WebglAddonType } from "@xterm/addon-webgl"
import type { IDisposable, Terminal as XTerm } from "@xterm/xterm"
import { Context, Effect, Option, Queue, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { TerminalClientMessage, TerminalServerMessage } from "@ade/protocol"
import { DesktopBridge } from "../../../services/DesktopBridge"
import { onColorSchemeChange, terminalTheme } from "./terminalTheme"

export const MIN_TERMINAL_HEIGHT = 140
export const MAX_TERMINAL_HEIGHT = 720
export const DEFAULT_TERMINAL_HEIGHT = 280

export const TerminalMountEvent = Schema.Union([
  Schema.TaggedStruct("Connected", {}),
  Schema.TaggedStruct("Disconnected", {}),
  Schema.TaggedStruct("Exited", { exitCode: Schema.NullOr(Schema.Int) }),
])
export type TerminalMountEvent = typeof TerminalMountEvent.Type

const encodeClientMessage = Schema.encodeSync(Schema.fromJsonString(TerminalClientMessage))
const decodeServerMessage = Schema.decodeUnknownOption(Schema.fromJsonString(TerminalServerMessage))

const toWsUrl = (serverUrl: string, terminalId: string): string => {
  const url = new URL(serverUrl)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  const basePath = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname
  url.pathname = `${basePath}/terminals/${encodeURIComponent(terminalId)}/ws`
  url.search = ""
  url.hash = ""
  return url.toString()
}

export const clampTerminalHeight = (height: number, min = MIN_TERMINAL_HEIGHT, max = MAX_TERMINAL_HEIGHT): number =>
  Math.round(Math.min(max, Math.max(min, height)))

const isToggleShortcut = (ev: KeyboardEvent): boolean => {
  if (ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === "`") return true
  if (ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "j") return true
  return false
}

const isClearShortcut = (ev: KeyboardEvent): boolean =>
  ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "k"

const isNativeClipboardShortcut = (ev: KeyboardEvent, term: XTerm): boolean => {
  if (!ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return false
  const key = ev.key.toLowerCase()
  if (key === "v") return true
  if (key === "c" && term.hasSelection()) return true
  return false
}

/** The part of a WebSocket the terminal mount uses. */
export type TerminalSocketConnection = Pick<
  WebSocket,
  "binaryType" | "readyState" | "send" | "close" | "onopen" | "onmessage" | "onclose" | "onerror"
>

/**
 * Opens the PTY WebSocket for a terminal. A Reference, so the app needs no
 * Layer for it; the workbench swaps in a scripted fake.
 */
export const TerminalSocket = Context.Reference<{ readonly open: (url: string) => TerminalSocketConnection }>(
  "ade/desktop/TerminalSocket",
  { defaultValue: () => ({ open: (url) => new WebSocket(url) }) },
)

export const AttachTerminalResize = Mount.makeStream(
  "AttachTerminalResize",
  { args: { minHeight: Schema.Int, maxHeight: Schema.Int } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<number>(
      Effect.fnUntraced(function*(queue) {
        let bounds = args
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            bounds = next
          })
        ).pipe(Effect.forkScoped)

        let dragging = false
        let startY = 0
        let startHeight = DEFAULT_TERMINAL_HEIGHT
        let lastSent = -1

        const onMove = (ev: PointerEvent) => {
          if (!dragging) return
          const viewportMax = typeof window !== "undefined"
            ? Math.max(bounds.minHeight, Math.floor(window.innerHeight * 0.75))
            : bounds.maxHeight
          const upper = Math.min(bounds.maxHeight, viewportMax)
          const next = clampTerminalHeight(startHeight + (startY - ev.clientY), bounds.minHeight, upper)
          if (next !== lastSent) {
            lastSent = next
            Queue.offerUnsafe(queue, next)
          }
        }

        const onUp = () => {
          dragging = false
        }

        const onDown = (ev: PointerEvent) => {
          if (ev.button !== 0) return
          ev.preventDefault()
          dragging = true
          startY = ev.clientY
          const measured = node.parentElement?.getBoundingClientRect().height
          startHeight = measured !== undefined && measured > 0 ? measured : DEFAULT_TERMINAL_HEIGHT
          lastSent = -1
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            node.addEventListener("pointerdown", onDown)
            if (typeof window !== "undefined") {
              window.addEventListener("pointermove", onMove)
              window.addEventListener("pointerup", onUp)
              window.addEventListener("pointercancel", onUp)
            }
          }),
          () =>
            Effect.sync(() => {
              dragging = false
              node.removeEventListener("pointerdown", onDown)
              if (typeof window !== "undefined") {
                window.removeEventListener("pointermove", onMove)
                window.removeEventListener("pointerup", onUp)
                window.removeEventListener("pointercancel", onUp)
              }
            }),
        )
      }),
    ),
)

export const AttachTerminal = Mount.makeStream(
  "AttachTerminal",
  { args: { terminalId: Schema.String, clearNonce: Schema.Int } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<TerminalMountEvent, never, DesktopBridge>(
      Effect.fnUntraced(function*(queue) {
        const bridge = yield* DesktopBridge
        const sockets = yield* TerminalSocket
        const [{ Terminal }, { FitAddon }, { WebLinksAddon }, { WebglAddon }] = yield* Effect.promise(() =>
          Promise.all([
            import("@xterm/xterm"),
            import("@xterm/addon-fit"),
            import("@xterm/addon-web-links"),
            import("@xterm/addon-webgl"),
          ])
        )

        let disposed = false
        let exited = false
        let lastCols = 0
        let lastRows = 0
        let rafId: number | null = null
        let prevClearNonce = args.clearNonce

        const term = new Terminal({
          cursorBlink: true,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Hiragino Sans", "BIZ UDGothic", "Yu Gothic UI", "Noto Sans Mono CJK JP", monospace',
          fontSize: 13,
          lineHeight: 1.35,
          scrollback: 5000,
          theme: terminalTheme(node),
        })

        const fitAddon = new FitAddon()
        const webLinksAddon = new WebLinksAddon((_event, uri) => {
          if (typeof window !== "undefined") {
            window.open(uri, "_blank", "noopener,noreferrer")
          }
        })

        term.loadAddon(fitAddon)
        term.loadAddon(webLinksAddon)
        term.open(node)

        const stopFollowingColorScheme = onColorSchemeChange(() => {
          term.options.theme = terminalTheme(node)
        })

        let webglAddon: WebglAddonType | null = null
        let contextLossSub: IDisposable | null = null
        try {
          const addon = new WebglAddon()
          term.loadAddon(addon)
          webglAddon = addon
          contextLossSub = addon.onContextLoss(() => {
            contextLossSub?.dispose()
            contextLossSub = null
            try {
              webglAddon?.dispose()
            } catch {
              // ignore
            }
            webglAddon = null
          })
        } catch {
          // WebGL2 unavailable; fall back to the default DOM renderer.
        }

        term.attachCustomKeyEventHandler((ev) => {
          if (isToggleShortcut(ev)) return false
          if (isClearShortcut(ev)) {
            if (ev.type === "keydown") {
              ev.preventDefault()
              term.clear()
            }
            return false
          }
          if (isNativeClipboardShortcut(ev, term)) return false
          return true
        })

        const ws = sockets.open(toWsUrl(bridge.config.serverUrl, args.terminalId))
        ws.binaryType = "arraybuffer"

        const sendResize = () => {
          if (disposed || node.clientWidth <= 0 || node.clientHeight <= 0) return
          fitAddon.fit()
          const { cols, rows } = term
          if (cols > 0 && rows > 0 && (cols !== lastCols || rows !== lastRows)) {
            lastCols = cols
            lastRows = rows
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encodeClientMessage({ _tag: "Resize", cols, rows }))
            }
          }
        }

        const scheduleFit = () => {
          if (disposed || rafId !== null || typeof window === "undefined") return
          rafId = window.requestAnimationFrame(() => {
            rafId = null
            sendResize()
          })
        }

        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => scheduleFit()) : null
        ro?.observe(node)

        const dataSub = term.onData((data) => {
          if (!disposed && !exited && ws.readyState === WebSocket.OPEN) {
            ws.send(encodeClientMessage({ _tag: "Input", data }))
          }
        })

        const resizeSub = term.onResize(({ cols, rows }) => {
          if (!disposed && cols > 0 && rows > 0 && (cols !== lastCols || rows !== lastRows)) {
            lastCols = cols
            lastRows = rows
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encodeClientMessage({ _tag: "Resize", cols, rows }))
            }
          }
        })

        ws.onopen = () => {
          if (disposed) return
          lastCols = 0
          lastRows = 0
          sendResize()
          if (lastCols === 0) scheduleFit()
          term.focus()
        }

        ws.onmessage = (ev) => {
          if (disposed) return
          if (ev.data instanceof ArrayBuffer) {
            term.write(new Uint8Array(ev.data))
            return
          }
          if (typeof ev.data === "string") {
            const parsed = decodeServerMessage(ev.data)
            if (Option.isNone(parsed)) return
            const msg = parsed.value
            if (msg._tag === "Ready") {
              if (msg.status === "exited") {
                exited = true
                Queue.offerUnsafe(queue, { _tag: "Exited", exitCode: msg.exitCode })
              } else {
                Queue.offerUnsafe(queue, { _tag: "Connected" })
              }
            } else {
              exited = true
              Queue.offerUnsafe(queue, { _tag: "Exited", exitCode: msg.exitCode })
            }
          }
        }

        ws.onclose = () => {
          if (!disposed && !exited) {
            Queue.offerUnsafe(queue, { _tag: "Disconnected" })
          }
        }

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.clearNonce !== prevClearNonce) {
              prevClearNonce = next.clearNonce
              term.clear()
            }
          })
        ).pipe(Effect.forkScoped)

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            disposed = true
            if (rafId !== null && typeof window !== "undefined") {
              window.cancelAnimationFrame(rafId)
            }
            ro?.disconnect()
            stopFollowingColorScheme()
            dataSub.dispose()
            resizeSub.dispose()
            ws.onopen = null
            ws.onmessage = null
            ws.onclose = null
            ws.onerror = null
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close(1000, "Detached")
            }
            contextLossSub?.dispose()
            contextLossSub = null
            try {
              webglAddon?.dispose()
            } catch {
              // ignore
            }
            webglAddon = null
            term.dispose()
          })
        )
      }),
    ),
)
