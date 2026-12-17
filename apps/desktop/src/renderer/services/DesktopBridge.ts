import { Context, Effect, Layer } from "effect"
import type { HiramakeConfig, ConfirmOptions, ExternalActionResult, ThemeSource } from "../../preload/api"

/** Platform bridge wrapping Electron preload config and native dialogs. */
export class DesktopBridge extends Context.Service<DesktopBridge, {
  readonly config: HiramakeConfig
  readonly pickDirectory: Effect.Effect<string | null>
  confirm(options: ConfirmOptions): Effect.Effect<boolean>
  openInEditor(path: string): Effect.Effect<ExternalActionResult>
  openInTerminal(path: string): Effect.Effect<ExternalActionResult>
  copyText(text: string): Effect.Effect<ExternalActionResult>
  setTheme(theme: ThemeSource): Effect.Effect<void>
}>()("hiramake/desktop/DesktopBridge") {
  static readonly layer = (config: HiramakeConfig) =>
    Layer.succeed(
      DesktopBridge,
      DesktopBridge.of({
        config,
        pickDirectory:
          typeof window !== "undefined" && window.hiramake
            ? Effect.promise(() => window.hiramake.pickDirectory())
            : Effect.succeed(null),
        confirm: (options) =>
          typeof window !== "undefined" && window.hiramake
            ? Effect.promise(() => window.hiramake.confirm(options))
            : Effect.sync(() =>
              typeof globalThis.confirm === "function" && globalThis.confirm(`${options.message}\n\n${options.detail}`)
            ),
        openInEditor: (path) =>
          typeof window !== "undefined" && window.hiramake
            ? Effect.tryPromise(() => window.hiramake.openInEditor(path)).pipe(
              Effect.catch((err) =>
                Effect.succeed({ ok: false, error: err instanceof Error ? err.message : String(err) })
              ),
            )
            : Effect.succeed({ ok: false, error: "エディタで開く機能はデスクトップアプリでのみ利用できます" }),
        openInTerminal: (path) =>
          typeof window !== "undefined" && window.hiramake
            ? Effect.tryPromise(() => window.hiramake.openInTerminal(path)).pipe(
              Effect.catch((err) =>
                Effect.succeed({ ok: false, error: err instanceof Error ? err.message : String(err) })
              ),
            )
            : Effect.succeed({ ok: false, error: "ターミナルで開く機能はデスクトップアプリでのみ利用できます" }),
        copyText: (text) =>
          typeof window !== "undefined" && window.hiramake
            ? Effect.tryPromise(() => window.hiramake.copyText(text)).pipe(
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
            : Effect.succeed({ ok: false, error: "クリップボードを利用できません" }),
        setTheme: (theme) =>
          typeof window !== "undefined" && window.hiramake
            ? Effect.promise(() => window.hiramake.setTheme(theme))
            : Effect.void,
      }),
    )
}
