import { Context, Effect, Layer } from "effect"
import type { AdeConfig, ConfirmOptions, ExternalActionResult } from "../../preload/api"

/** Platform bridge wrapping Electron preload config and native dialogs. */
export class DesktopBridge extends Context.Service<DesktopBridge, {
  readonly config: AdeConfig
  readonly pickDirectory: Effect.Effect<string | null>
  confirm(options: ConfirmOptions): Effect.Effect<boolean>
  openInEditor(path: string): Effect.Effect<ExternalActionResult>
  openInTerminal(path: string): Effect.Effect<ExternalActionResult>
  copyText(text: string): Effect.Effect<ExternalActionResult>
}>()("ade/desktop/DesktopBridge") {
  static readonly layer = (config: AdeConfig) =>
    Layer.succeed(
      DesktopBridge,
      DesktopBridge.of({
        config,
        pickDirectory:
          typeof window !== "undefined" && window.ade
            ? Effect.promise(() => window.ade.pickDirectory())
            : Effect.succeed(null),
        confirm: (options) =>
          typeof window !== "undefined" && window.ade
            ? Effect.promise(() => window.ade.confirm(options))
            : Effect.sync(() =>
              typeof globalThis.confirm === "function" && globalThis.confirm(`${options.message}\n\n${options.detail}`)
            ),
        openInEditor: (path) =>
          typeof window !== "undefined" && window.ade
            ? Effect.tryPromise(() => window.ade.openInEditor(path)).pipe(
              Effect.catch((err) =>
                Effect.succeed({ ok: false, error: err instanceof Error ? err.message : String(err) })
              ),
            )
            : Effect.succeed({ ok: false, error: "Opening an editor is only available in the desktop app" }),
        openInTerminal: (path) =>
          typeof window !== "undefined" && window.ade
            ? Effect.tryPromise(() => window.ade.openInTerminal(path)).pipe(
              Effect.catch((err) =>
                Effect.succeed({ ok: false, error: err instanceof Error ? err.message : String(err) })
              ),
            )
            : Effect.succeed({ ok: false, error: "Opening a terminal is only available in the desktop app" }),
        copyText: (text) =>
          typeof window !== "undefined" && window.ade
            ? Effect.tryPromise(() => window.ade.copyText(text)).pipe(
              Effect.as({ ok: true }),
              Effect.catch((err) =>
                Effect.succeed({ ok: false, error: err instanceof Error ? err.message : String(err) })
              ),
            )
            : typeof navigator !== "undefined" && navigator.clipboard
            ? Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
              Effect.as({ ok: true }),
              Effect.catch((err) =>
                Effect.succeed({ ok: false, error: err instanceof Error ? err.message : String(err) })
              ),
            )
            : Effect.succeed({ ok: false, error: "Clipboard is unavailable" }),
      }),
    )
}
