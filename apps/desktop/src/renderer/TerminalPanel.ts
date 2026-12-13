import * as stylex from "@stylexjs/stylex"
import type { WebglAddon as WebglAddonType } from "@xterm/addon-webgl"
import type { IDisposable, Terminal as XTerm } from "@xterm/xterm"
import { Cause, Context, Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Mount, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  TerminalClientMessage,
  TerminalInfo,
  TerminalServerMessage,
} from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { CommandError } from "./Commands"
import { DesktopBridge } from "./DesktopBridge"
import { sharedStyles } from "./sharedStyles"
import {
  CloseTerminal,
  CreateTerminal,
  RefreshWorktreeTerminals,
  WorktreeTerminals,
} from "./TerminalQueries"
import { colors, fonts } from "./tokens.stylex"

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
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          fontSize: 13,
          lineHeight: 1.35,
          scrollback: 5000,
          theme: {
            background: "#0f1115",
            foreground: "#eceff4",
            cursor: "#eceff4",
            cursorAccent: "#0f1115",
            selectionBackground: "rgba(91, 140, 255, 0.35)",
          },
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

const styles = stylex.create({
  drawer: {
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    backgroundColor: colors.bgApp,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    overflow: "hidden",
  },
  drawerHeight: (height: number) => ({ height }),
  resizeHandle: {
    height: 5,
    flexShrink: 0,
    cursor: "ns-resize",
    backgroundColor: { default: "transparent", ":hover": colors.borderFocus },
  },
  header: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBlock: 4,
    paddingInline: 8,
    backgroundColor: colors.bgSidebar,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  tabGroup: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
  },
  tabList: {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 2,
    overflowX: "auto",
  },
  sessionTab: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: "transparent",
  },
  sessionTabActive: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.border,
  },
  sessionTabBtn: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    paddingBlock: 4,
    paddingLeft: 8,
    paddingRight: 2,
    backgroundColor: "transparent",
    borderWidth: 0,
    borderStyle: "none",
    color: { default: colors.textSecondary, ":hover": colors.textPrimary },
    fontFamily: fonts.mono,
    fontSize: 12,
    cursor: "pointer",
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
  },
  sessionTabBtnActive: {
    color: colors.textPrimary,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
    flexShrink: 0,
  },
  dotRunning: {
    backgroundColor: colors.success,
  },
  dotExited: {
    backgroundColor: colors.textMuted,
  },
  dotDisconnected: {
    backgroundColor: colors.warning,
  },
  iconBtn: {
    width: 22,
    height: 22,
    padding: 0,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 5,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: { default: "transparent", ":hover:enabled": colors.bgSurface },
    color: colors.textSecondary,
    fontFamily: "inherit",
    fontSize: 13,
    lineHeight: 1,
    cursor: { default: "pointer", ":disabled": "not-allowed" },
    opacity: { default: null, ":disabled": 0.45 },
    outlineWidth: { default: null, ":focus-visible": 2 },
    outlineStyle: { default: null, ":focus-visible": "solid" },
    outlineColor: { default: null, ":focus-visible": colors.borderFocus },
  },
  headerRight: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  cwdLabel: {
    fontSize: 11,
    color: colors.textMuted,
    maxWidth: 200,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  actionBtn: {
    height: 22,
    paddingBlock: 0,
    paddingInline: 8,
    fontSize: 11,
  },
  alert: {
    flexShrink: 0,
    paddingBlock: 6,
    paddingInline: 12,
    backgroundColor: colors.dangerBgSoft,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.dangerBorderStrong,
    color: colors.dangerText,
    fontSize: 12,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  body: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    paddingBlock: 4,
    paddingInline: 8,
  },
  xtermHost: {
    flex: 1,
    minHeight: 0,
    width: "100%",
    height: "100%",
    overflow: "hidden",
  },
  centerState: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    color: colors.textSecondary,
    fontSize: 12,
  },
})

const failureMessage = (cause: Cause.Cause<CommandError>): string =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (err) => err.message,
    onNone: () => Cause.pretty(cause),
  })

const ConnectionStatus = Schema.Literals(["connecting", "connected", "disconnected", "exited"])

export const TerminalPanelMessage = UiSchema.TaggedEnum({
  LoadedEmptyTerminals: {},
  ClickedNewTerminal: {},
  SucceededCreateTerminal: { terminal: TerminalInfo },
  FailedCreateTerminal: { message: Schema.String },
  SelectedTab: { terminalId: Schema.String },
  ClickedCloseTerminal: { terminalId: Schema.String },
  SucceededCloseTerminal: { terminalId: Schema.String },
  FailedCloseTerminal: { terminalId: Schema.String, message: Schema.String },
  ClickedRestartTerminal: { terminalId: Schema.String },
  CompletedRestartClose: { terminalId: Schema.String },
  ClickedHideDrawer: {},
  ClickedClear: {},
  ClickedReconnect: {},
  TerminalMounted: { terminalId: Schema.String, event: TerminalMountEvent },
  DraggedResize: { height: Schema.Int },
  DismissedError: {},
})

export const TerminalPanelEvents = UiSchema.TaggedEnum({
  Closed: {},
  Resized: { height: Schema.Int },
  SelectedTerminal: { terminalId: Schema.NullOr(Schema.String) },
})

const resolveActiveTerminal = (
  terminals: ReadonlyArray<TerminalInfo>,
  activeTerminalId: string | null,
  preferredTerminalId: string | null,
): TerminalInfo | undefined => {
  if (activeTerminalId !== null) {
    const match = terminals.find((t) => t.terminalId === activeTerminalId)
    if (match !== undefined) return match
  }
  if (preferredTerminalId !== null) {
    const preferred = terminals.find((t) => t.terminalId === preferredTerminalId)
    if (preferred !== undefined) return preferred
  }
  return terminals[0]
}

export const TerminalPanelNoDeps = Html.component({
  name: "TerminalPanel",
  props: Schema.Struct({
    cwd: Schema.String,
    title: Schema.String,
    connected: Schema.Boolean,
    height: Schema.Int,
    preferredTerminalId: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    activeTerminalId: Schema.NullOr(Schema.String),
    autoSpawned: Schema.Boolean,
    closingLast: Schema.Boolean,
    connection: ConnectionStatus,
    exitCodes: Schema.Record(Schema.String, Schema.NullOr(Schema.Int)),
    closingIds: Schema.Array(Schema.String),
    restarting: Schema.Boolean,
    clearNonce: Schema.Int,
    reconnectNonce: Schema.Int,
    error: Schema.NullOr(Schema.String),
  }),
  message: TerminalPanelMessage,
  events: TerminalPanelEvents,
  queries: {
    terminals: {
      query: WorktreeTerminals,
      dropPrevious: true,
      args: ({ props }) => props.connected ? { path: props.cwd } : undefined,
      onChange: (result) =>
        AsyncResult.isSuccess(result) && !result.waiting && result.value.length === 0
          ? TerminalPanelMessage.LoadedEmptyTerminals()
          : undefined,
    },
  },
}).make({
  init: () => ({
    activeTerminalId: null,
    autoSpawned: false,
    closingLast: false,
    connection: "connecting",
    exitCodes: {},
    closingIds: [],
    restarting: false,
    clearNonce: 0,
    reconnectNonce: 0,
    error: null,
  }),
  update: {
    LoadedEmptyTerminals: ($) => {
      if ($.model.autoSpawned || $.model.closingLast || $.model.restarting || !$.props.connected) {
        return $.model
      }
      return $.evolve({ autoSpawned: true, error: null }).run(
        CreateTerminal.make({ cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
            onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
          }),
        ),
      )
    },
    ClickedNewTerminal: ($) => {
      if (!$.props.connected) return $.model
      return $.evolve({ error: null, closingLast: false }).run(
        CreateTerminal.make({ cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
            onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
          }),
        ),
      )
    },
    SucceededCreateTerminal: ($, { terminal }) =>
      $.evolve({
        activeTerminalId: terminal.terminalId,
        connection: "connecting",
        restarting: false,
        closingLast: false,
        error: null,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: terminal.terminalId })),
    FailedCreateTerminal: ($, { message }) =>
      $.evolve({
        restarting: false,
        error: message,
      }),
    SelectedTab: ($, { terminalId }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId)
      if (active?.terminalId === terminalId) return $.model
      return $.evolve({
        activeTerminalId: terminalId,
        connection: "connecting",
        error: null,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId }))
    },
    ClickedCloseTerminal: ($, { terminalId }) => {
      if (!$.props.connected || $.model.closingIds.includes(terminalId)) return $.model
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId)
      const remaining = terminals.filter((t) => t.terminalId !== terminalId)
      const index = terminals.findIndex((t) => t.terminalId === terminalId)
      const neighbor = remaining[Math.min(Math.max(0, index), Math.max(0, remaining.length - 1))]
      const switchActive = active?.terminalId === terminalId

      return $.evolve({
        closingIds: (ids) => [...ids, terminalId],
        closingLast: remaining.length === 0,
        activeTerminalId: switchActive ? (neighbor?.terminalId ?? null) : $.model.activeTerminalId,
        connection: switchActive ? "connecting" : $.model.connection,
        error: null,
      }).run(
        CloseTerminal.make({ terminalId, cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: () => TerminalPanelMessage.SucceededCloseTerminal({ terminalId }),
            onFailure: (err) => TerminalPanelMessage.FailedCloseTerminal({ terminalId, message: err.message }),
          }),
        ),
      )
    },
    SucceededCloseTerminal: ($, { terminalId }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const remaining = terminals.filter((t) => t.terminalId !== terminalId)
      if (remaining.length === 0) {
        return $.evolve({
          closingIds: (ids) => ids.filter((id) => id !== terminalId),
          activeTerminalId: null,
        }).emit(
          TerminalPanelEvents.SelectedTerminal({ terminalId: null }),
          TerminalPanelEvents.Closed(),
        )
      }
      const nextActive = resolveActiveTerminal(remaining, $.model.activeTerminalId, $.props.preferredTerminalId)
      const nextId = nextActive?.terminalId ?? remaining[0]!.terminalId
      return $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        activeTerminalId: nextId,
      }).emit(TerminalPanelEvents.SelectedTerminal({ terminalId: nextId }))
    },
    FailedCloseTerminal: ($, { terminalId, message }) =>
      $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        closingLast: false,
        restarting: false,
        error: message,
      }),
    ClickedRestartTerminal: ($, { terminalId }) => {
      if (!$.props.connected || $.model.restarting || $.model.closingIds.includes(terminalId)) return $.model
      return $.evolve({
        restarting: true,
        closingIds: (ids) => [...ids, terminalId],
        error: null,
      }).run(
        CloseTerminal.make({ terminalId, cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: () => TerminalPanelMessage.CompletedRestartClose({ terminalId }),
            onFailure: (err) => TerminalPanelMessage.FailedCloseTerminal({ terminalId, message: err.message }),
          }),
        ),
      )
    },
    CompletedRestartClose: ($, { terminalId }) =>
      $.evolve({
        closingIds: (ids) => ids.filter((id) => id !== terminalId),
        connection: "connecting",
        error: null,
      }).run(
        CreateTerminal.make({ cwd: $.props.cwd }).pipe(
          Command.match({
            onSuccess: (terminal) => TerminalPanelMessage.SucceededCreateTerminal({ terminal }),
            onFailure: (err) => TerminalPanelMessage.FailedCreateTerminal({ message: err.message }),
          }),
        ),
      ),
    ClickedHideDrawer: ($) => $.emit(TerminalPanelEvents.Closed()),
    ClickedClear: ($) => $.evolve({ clearNonce: (n) => n + 1 }),
    ClickedReconnect: ($) =>
      $.evolve({
        reconnectNonce: (n) => n + 1,
        connection: "connecting",
        error: null,
      }),
    TerminalMounted: ($, { terminalId, event }) => {
      const terminals = AsyncResult.isSuccess($.queries.terminals) ? $.queries.terminals.value : []
      const active = resolveActiveTerminal(terminals, $.model.activeTerminalId, $.props.preferredTerminalId)
      if (active?.terminalId !== terminalId) return $.model
      switch (event._tag) {
        case "Connected":
          return $.evolve({ connection: "connected" })
        case "Disconnected":
          return $.evolve({ connection: "disconnected" })
        case "Exited":
          return $.evolve({
            connection: "exited",
            exitCodes: (codes) => ({ ...codes, [terminalId]: event.exitCode }),
          }).run(RefreshWorktreeTerminals.make({ path: $.props.cwd }))
      }
    },
    DraggedResize: ($, { height }) => $.emit(TerminalPanelEvents.Resized({ height })),
    DismissedError: ($) => $.evolve({ error: null }),
  },
  view: (h, model) => {
    const terminalsResult = h.queries.terminals
    const terminals = AsyncResult.isSuccess(terminalsResult) ? terminalsResult.value : []
    const active = resolveActiveTerminal(terminals, model.activeTerminalId, h.props.preferredTerminalId)
    const creating = h.isRunning(CreateTerminal) || model.restarting

    const titleCounts = new Map<string, number>()
    const tabLabels = new Map<string, string>()
    for (const term of terminals) {
      const next = (titleCounts.get(term.title) ?? 0) + 1
      titleCounts.set(term.title, next)
      tabLabels.set(term.terminalId, next === 1 ? term.title : `${term.title} ${next}`)
    }

    const activeExited = active !== undefined &&
      (active.status === "exited" || model.connection === "exited")
    const activeExitCode = active === undefined
      ? null
      : (model.exitCodes[active.terminalId] ?? active.exitCode)
    const activeDisconnected = active !== undefined && !activeExited && model.connection === "disconnected"

    const statusBadge = () => {
      if (active === undefined) return null
      if (activeExited) {
        const text = activeExitCode === null ? "exited" : `exited (${activeExitCode})`
        return [
          h.span.attrs(stylex.attrs(sharedStyles.badge)).children(text),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.actionBtn))
            .disabled(!h.props.connected || creating)
            .on("click", TerminalPanelMessage.ClickedRestartTerminal({ terminalId: active.terminalId }))
            .children("Restart"),
        ]
      }
      if (activeDisconnected) {
        return [
          h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval)).children("disconnected"),
          h.button
            .attr("type", "button")
            .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.actionBtn))
            .disabled(!h.props.connected)
            .on("click", TerminalPanelMessage.ClickedReconnect())
            .children("Reconnect"),
        ]
      }
      if (model.connection === "connected") {
        return h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeIdle)).children("running")
      }
      return h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeRunning)).children("connecting")
    }

    const renderBody = () => {
      if (!h.props.connected && AsyncResult.isInitial(terminalsResult)) {
        return h.div.attrs(stylex.attrs(styles.centerState)).children("Waiting for server connection…")
      }
      return AsyncResult.match(terminalsResult, {
        onInitial: () => h.div.attrs(stylex.attrs(styles.centerState)).children("Starting terminal…"),
        onFailure: ({ cause }) =>
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.centerState)).children(failureMessage(cause)),
        onSuccess: () => {
          if (active === undefined) {
            return h.div.attrs(stylex.attrs(styles.centerState)).children(
              creating ? "Starting terminal…" : "No active terminal.",
            )
          }
          return h.div
            .key(`xterm:${active.terminalId}:${model.reconnectNonce}`)
            .attrs(stylex.attrs(styles.xtermHost))
            .onMount(
              AttachTerminal({
                terminalId: active.terminalId,
                clearNonce: model.clearNonce,
              }).pipe(
                Mount.map((event) =>
                  TerminalPanelMessage.TerminalMounted({ terminalId: active.terminalId, event })
                ),
              ),
            )
        },
      })
    }

    return h.section
      .attr("aria-label", "Terminal")
      .attrs(stylex.attrs(styles.drawer, styles.drawerHeight(h.props.height)))
      .children(
        h.div
          .attr("role", "separator")
          .attr("aria-orientation", "horizontal")
          .attr("aria-label", "Resize terminal")
          .attrs(stylex.attrs(styles.resizeHandle))
          .onMount(
            AttachTerminalResize({
              minHeight: MIN_TERMINAL_HEIGHT,
              maxHeight: MAX_TERMINAL_HEIGHT,
            }).pipe(
              Mount.map((height) => TerminalPanelMessage.DraggedResize({ height })),
            ),
          ),
        h.header.attrs(stylex.attrs(styles.header)).children(
          h.div.attrs(stylex.attrs(styles.tabGroup)).children(
            h.div.attr("role", "tablist").attr("aria-label", "Terminals").attrs(stylex.attrs(styles.tabList)).children(
              terminals.map((term) => {
                const isActive = active?.terminalId === term.terminalId
                const label = tabLabels.get(term.terminalId) ?? term.title
                const isExited = term.status === "exited" ||
                  (isActive && model.connection === "exited")
                const isDisconnected = !isExited && isActive && model.connection === "disconnected"
                const dotStyle = isExited
                  ? styles.dotExited
                  : isDisconnected
                  ? styles.dotDisconnected
                  : styles.dotRunning
                const closing = model.closingIds.includes(term.terminalId)

                return h.div
                  .key(term.terminalId)
                  .attrs(stylex.attrs(styles.sessionTab, isActive && styles.sessionTabActive))
                  .children(
                    h.button
                      .attr("type", "button")
                      .attr("role", "tab")
                      .attr("aria-selected", isActive ? "true" : "false")
                      .attrs(stylex.attrs(styles.sessionTabBtn, isActive && styles.sessionTabBtnActive))
                      .on("click", TerminalPanelMessage.SelectedTab({ terminalId: term.terminalId }))
                      .children(
                        h.span.attr("aria-hidden", "true").attrs(stylex.attrs(styles.statusDot, dotStyle)),
                        h.span(label),
                      ),
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `Kill terminal ${label}`)
                      .attr("title", `Kill ${label}`)
                      .attrs(stylex.attrs(styles.iconBtn))
                      .disabled(!h.props.connected || closing)
                      .on("click", TerminalPanelMessage.ClickedCloseTerminal({ terminalId: term.terminalId }))
                      .children("×"),
                  )
              }),
            ),
            h.button
              .attr("type", "button")
              .attr("aria-label", "New terminal")
              .attr("title", "New terminal")
              .attrs(stylex.attrs(styles.iconBtn))
              .disabled(!h.props.connected || creating)
              .on("click", TerminalPanelMessage.ClickedNewTerminal())
              .children("+"),
          ),
          h.div.attrs(stylex.attrs(styles.headerRight)).children(
            h.span.attr("title", h.props.cwd).attrs(stylex.attrs(styles.cwdLabel)).children(h.props.title),
            statusBadge(),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Clear terminal")
              .attr("title", "Clear terminal (Cmd+K)")
              .attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary, styles.actionBtn))
              .disabled(active === undefined)
              .on("click", TerminalPanelMessage.ClickedClear())
              .children("Clear"),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Hide terminal")
              .attr("title", "Hide terminal (Ctrl+` / Cmd+J)")
              .attrs(stylex.attrs(styles.iconBtn))
              .on("click", TerminalPanelMessage.ClickedHideDrawer())
              .children("⌄"),
          ),
        ),
        model.error !== null &&
          h.div.attr("role", "alert").attrs(stylex.attrs(styles.alert)).children(
            h.span(model.error),
            h.button
              .attr("type", "button")
              .attr("aria-label", "Dismiss terminal error")
              .attrs(stylex.attrs(styles.iconBtn))
              .on("click", TerminalPanelMessage.DismissedError())
              .children("×"),
          ),
        h.div.attrs(stylex.attrs(styles.body)).children(renderBody()),
      )
  },
})

export const TerminalPanel = TerminalPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      WorktreeTerminals.layer,
      CreateTerminal.layer,
      CloseTerminal.layer,
      RefreshWorktreeTerminals.layer,
    ).pipe(Layer.provide(AdeClient.layer)),
  ),
)
