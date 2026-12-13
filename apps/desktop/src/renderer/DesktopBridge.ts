import { Context, Effect, Layer } from "effect"
import type { AdeConfig, ConfirmOptions } from "../preload/api"

/** Platform bridge wrapping Electron preload config and native dialogs. */
export class DesktopBridge extends Context.Service<DesktopBridge, {
  readonly config: AdeConfig
  readonly pickDirectory: Effect.Effect<string | null>
  confirm(options: ConfirmOptions): Effect.Effect<boolean>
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
      }),
    )
}
